import { and, eq, isNull, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import { ApiError, isApiError } from "@/lib/api/error";
import { resolveBranchScope } from "@/lib/branch-scope";
import { accountingAccounts, branches, users } from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import {
  listActiveLegalEntitiesIn,
  resolveEntityScopePolicy,
} from "./legal-entity-service";

export interface TaxDeterminationContext {
  companyId: string;
  actorId: string;
  role: Role;
}

const daySchema = z.iso.date().refine(v => v >= "0001-01-01", "Fecha inválida.");

export const taxSummaryQuerySchema = z
  .object({
    fromDate: daySchema,
    toDate: daySchema,
    branchId: z.uuid().nullable().optional(),
    legalEntityId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine(d => d.fromDate <= d.toDate, {
    message: "La fecha inicial no puede ser posterior a la fecha final.",
  });

export type FiscalBucketKey =
  | "IVA_TRASLADADO_COBRADO"
  | "IVA_TRASLADADO_NO_COBRADO"
  | "IVA_ACREDITABLE_PAGADO"
  | "IVA_POR_ACREDITAR"
  | "ISR_RETENIDO_SUELDOS"
  | "ISR_RETENIDO_ARRENDAMIENTO"
  | "ISR_RETENIDO_HONORARIOS_RESICO"
  | "IVA_RETENIDO"
  | "IEPS_POR_PAGAR";

export interface FiscalAccountSummary {
  accountId: string;
  code: string;
  name: string;
  satGroupCode: string | null;
  bucket: FiscalBucketKey;
  periodNetCents: number;
  closingBalanceCents: number;
}

export interface TaxDeterminationReport {
  period: {
    fromDate: string;
    toDate: string;
    branchId: string | null;
    branchName: string | null;
    legalEntityId?: string | null;
    legalEntityRfc?: string | null;
    legalEntityName?: string | null;
  };
  iva: {
    trasladadoCobradoCents: number;
    acreditablePagadoCents: number;
    netoCents: number;
    status: "A_CARGO" | "A_FAVOR" | "CERO";
  };
  puentes: {
    ivaTrasladadoNoCobradoCents: number;
    ivaPorAcreditarCents: number;
  };
  retenciones: {
    isrSueldosCents: number;
    isrArrendamientoCents: number;
    isrHonorariosResicoCents: number;
    ivaRetenidoCents: number;
    iepsPorPagarCents: number;
    totalPorEnterarCents: number;
  };
  accounts: FiscalAccountSummary[];
}

export interface RawFiscalLedgerRow {
  accountId: string;
  code: string;
  name: string;
  satGroupCode: string | null;
  ruleRoles: readonly string[];
  periodDebitCents: number;
  periodCreditCents: number;
  closingDebitCents: number;
  closingCreditCents: number;
}

const ASSET_BUCKETS = new Set<FiscalBucketKey>([
  "IVA_ACREDITABLE_PAGADO",
  "IVA_POR_ACREDITAR",
]);

/**
 * Classifies an account into its Mexican fiscal determination bucket using
 * explicit `satGroupCode` (Anexo 24) first and `accounting_rule_entries.role` second.
 */
export function classifyFiscalAccountBucket(
  satGroupCode: string | null | undefined,
  ruleRoles: readonly string[],
): FiscalBucketKey | null {
  const sat = satGroupCode?.trim() ?? null;
  if (sat === "208.01") return "IVA_TRASLADADO_COBRADO";
  if (sat === "209.01") return "IVA_TRASLADADO_NO_COBRADO";
  if (sat === "118.01") return "IVA_ACREDITABLE_PAGADO";
  if (sat === "119.01") return "IVA_POR_ACREDITAR";
  if (sat === "216.01") return "ISR_RETENIDO_SUELDOS";
  if (sat === "216.03") return "ISR_RETENIDO_ARRENDAMIENTO";
  if (sat === "216.04") return "ISR_RETENIDO_HONORARIOS_RESICO";
  if (sat === "216.10") return "IVA_RETENIDO";
  if (sat === "208.02") return "IEPS_POR_PAGAR";

  const roles = new Set(ruleRoles);
  if (roles.has("SALES_TAX_COLLECTED")) return "IVA_TRASLADADO_COBRADO";
  if (roles.has("SALES_TAX_PENDING")) return "IVA_TRASLADADO_NO_COBRADO";
  if (roles.has("RECOVERABLE_TAX_PAID")) return "IVA_ACREDITABLE_PAGADO";
  if (roles.has("RECOVERABLE_TAX_PENDING")) return "IVA_POR_ACREDITAR";
  if (roles.has("PAYROLL_ISR_WITHHELD")) return "ISR_RETENIDO_SUELDOS";
  if (roles.has("ISR_WITHHELD_PAYABLE")) return "ISR_RETENIDO_HONORARIOS_RESICO";
  if (roles.has("IVA_WITHHELD_PAYABLE")) return "IVA_RETENIDO";
  if (roles.has("IEPS_PAYABLE")) return "IEPS_POR_PAGAR";
  return null;
}

/** Pure deterministic aggregator fed exclusively by POSTED journal sums. */
export function computeTaxDeterminationFromRows(
  rows: readonly RawFiscalLedgerRow[],
  period: TaxDeterminationReport["period"],
): TaxDeterminationReport {
  const accounts: FiscalAccountSummary[] = [];

  let trasladadoCobradoCents = 0;
  let acreditablePagadoCents = 0;
  let ivaTrasladadoNoCobradoCents = 0;
  let ivaPorAcreditarCents = 0;
  let isrSueldosCents = 0;
  let isrArrendamientoCents = 0;
  let isrHonorariosResicoCents = 0;
  let ivaRetenidoCents = 0;
  let iepsPorPagarCents = 0;

  for (const row of rows) {
    const bucket = classifyFiscalAccountBucket(row.satGroupCode, row.ruleRoles);
    if (!bucket) continue;

    const isAsset = ASSET_BUCKETS.has(bucket);
    const periodNetCents = isAsset
      ? row.periodDebitCents - row.periodCreditCents
      : row.periodCreditCents - row.periodDebitCents;
    const closingBalanceCents = isAsset
      ? row.closingDebitCents - row.closingCreditCents
      : row.closingCreditCents - row.closingDebitCents;

    accounts.push({
      accountId: row.accountId,
      code: row.code,
      name: row.name,
      satGroupCode: row.satGroupCode,
      bucket,
      periodNetCents,
      closingBalanceCents,
    });

    switch (bucket) {
      case "IVA_TRASLADADO_COBRADO":
        trasladadoCobradoCents += periodNetCents;
        break;
      case "IVA_ACREDITABLE_PAGADO":
        acreditablePagadoCents += periodNetCents;
        break;
      case "IVA_TRASLADADO_NO_COBRADO":
        ivaTrasladadoNoCobradoCents += closingBalanceCents;
        break;
      case "IVA_POR_ACREDITAR":
        ivaPorAcreditarCents += closingBalanceCents;
        break;
      case "ISR_RETENIDO_SUELDOS":
        isrSueldosCents += periodNetCents;
        break;
      case "ISR_RETENIDO_ARRENDAMIENTO":
        isrArrendamientoCents += periodNetCents;
        break;
      case "ISR_RETENIDO_HONORARIOS_RESICO":
        isrHonorariosResicoCents += periodNetCents;
        break;
      case "IVA_RETENIDO":
        ivaRetenidoCents += periodNetCents;
        break;
      case "IEPS_POR_PAGAR":
        iepsPorPagarCents += periodNetCents;
        break;
    }
  }

  const netoCents = trasladadoCobradoCents - acreditablePagadoCents;
  const status: "A_CARGO" | "A_FAVOR" | "CERO" =
    netoCents > 0 ? "A_CARGO" : netoCents < 0 ? "A_FAVOR" : "CERO";

  const totalPorEnterarCents =
    Math.max(0, isrSueldosCents) +
    Math.max(0, isrArrendamientoCents) +
    Math.max(0, isrHonorariosResicoCents) +
    Math.max(0, ivaRetenidoCents) +
    Math.max(0, iepsPorPagarCents);

  accounts.sort((a, b) => a.code.localeCompare(b.code));

  return {
    period,
    iva: {
      trasladadoCobradoCents,
      acreditablePagadoCents,
      netoCents,
      status,
    },
    puentes: {
      ivaTrasladadoNoCobradoCents,
      ivaPorAcreditarCents,
    },
    retenciones: {
      isrSueldosCents,
      isrArrendamientoCents,
      isrHonorariosResicoCents,
      ivaRetenidoCents,
      iepsPorPagarCents,
      totalPorEnterarCents,
    },
    accounts,
  };
}

export async function getTaxDeterminationSummary(
  ctx: TaxDeterminationContext,
  input: z.input<typeof taxSummaryQuerySchema>,
): Promise<TaxDeterminationReport> {
  try {
    const data = taxSummaryQuerySchema.parse(input);
    if (!hasPermission(ctx.role, "accounting", "read")) {
      throw ApiError.forbidden("No tienes permiso para consultar la determinación de impuestos.");
    }
    const principal = z
      .object({ companyId: z.uuid(), actorId: z.string().trim().min(1).max(160) })
      .parse({ companyId: ctx.companyId, actorId: ctx.actorId });

    return await withCompanyContext({ companyId: principal.companyId }, async tx => {
      const [actor] = await tx
        .select({ id: users.id, branchId: users.branchId })
        .from(users)
        .where(
          and(
            eq(users.id, principal.actorId),
            eq(users.companyId, principal.companyId),
            eq(users.role, ctx.role),
            eq(users.active, true),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);
      if (!actor) throw ApiError.forbidden("El actor no está activo en esta empresa con ese permiso.");

      const scope = resolveBranchScope(ctx.role, actor.branchId);
      if (scope.kind === "NONE") {
        throw ApiError.forbidden("No tienes una sucursal asignada para consultar determinación fiscal.");
      }

      let effectiveBranchId: string | null = data.branchId ?? null;
      if (scope.kind === "BRANCH") {
        if (data.branchId && data.branchId !== scope.branchId) {
          throw ApiError.forbidden("No tienes acceso a esta sucursal.");
        }
        effectiveBranchId = scope.branchId;
      }

      let branchName: string | null = null;
      if (effectiveBranchId) {
        const [branch] = await tx
          .select({ id: branches.id, name: branches.name })
          .from(branches)
          .where(and(eq(branches.id, effectiveBranchId), eq(branches.companyId, principal.companyId)))
          .limit(1);
        if (!branch) throw ApiError.notFound("La sucursal indicada no existe en esta empresa.");
        branchName = branch.name;
      }

      const accounts = await tx
        .select({
          id: accountingAccounts.id,
          code: accountingAccounts.code,
          name: accountingAccounts.name,
          satGroupCode: accountingAccounts.satGroupCode,
        })
        .from(accountingAccounts)
        .where(eq(accountingAccounts.companyId, principal.companyId));

      const ruleRoleRes = await tx.execute<{ account_id: string; role: string }>(sql`
        SELECT DISTINCT account_id, role
        FROM accounting_rule_entries
        WHERE company_id = ${principal.companyId}
      `);
      const rolesByAccount = new Map<string, string[]>();
      for (const r of ruleRoleRes.rows) {
        const list = rolesByAccount.get(r.account_id) ?? [];
        list.push(r.role);
        rolesByAccount.set(r.account_id, list);
      }

      const activeEntities = await listActiveLegalEntitiesIn(tx, principal.companyId);
      const entityScope = resolveEntityScopePolicy({
        activeEntities,
        requestedViewMode: "FISCAL",
        requestedLegalEntityId: data.legalEntityId ?? null,
        requireSingleEntity: true,
        singleEntityRequiredMessage:
          "El IVA y las retenciones se declaran por RFC ante el SAT. Selecciona una razón social específica.",
      });

      const branchFilter = effectiveBranchId ? sql`AND j.branch_id = ${effectiveBranchId}` : sql``;
      const entityFilter = entityScope.legalEntityId
        ? sql`AND j.legal_entity_id = ${entityScope.legalEntityId}`
        : sql``;
      const sumsRes = await tx.execute<{
        account_id: string;
        period_debit: string;
        period_credit: string;
        closing_debit: string;
        closing_credit: string;
      }>(sql`
        SELECT
          l.account_id,
          coalesce(sum(CASE WHEN j.accounting_date >= ${data.fromDate} AND j.accounting_date <= ${data.toDate} THEN l.debit_cents ELSE 0 END), 0)::text AS period_debit,
          coalesce(sum(CASE WHEN j.accounting_date >= ${data.fromDate} AND j.accounting_date <= ${data.toDate} THEN l.credit_cents ELSE 0 END), 0)::text AS period_credit,
          coalesce(sum(l.debit_cents), 0)::text AS closing_debit,
          coalesce(sum(l.credit_cents), 0)::text AS closing_credit
        FROM accounting_journals j
        JOIN accounting_journal_lines l ON l.company_id = j.company_id AND l.journal_id = j.id
        WHERE j.company_id = ${principal.companyId}
          AND j.status = 'POSTED'
          AND j.accounting_date <= ${data.toDate}
          ${branchFilter}
          ${entityFilter}
        GROUP BY l.account_id
      `);
      const sumsByAccount = new Map(sumsRes.rows.map(r => [r.account_id, r]));

      const rawRows: RawFiscalLedgerRow[] = accounts.map(acc => {
        const sums = sumsByAccount.get(acc.id);
        return {
          accountId: acc.id,
          code: acc.code,
          name: acc.name,
          satGroupCode: acc.satGroupCode,
          ruleRoles: rolesByAccount.get(acc.id) ?? [],
          periodDebitCents: Number(sums?.period_debit ?? 0),
          periodCreditCents: Number(sums?.period_credit ?? 0),
          closingDebitCents: Number(sums?.closing_debit ?? 0),
          closingCreditCents: Number(sums?.closing_credit ?? 0),
        };
      });

      return computeTaxDeterminationFromRows(rawRows, {
        fromDate: data.fromDate,
        toDate: data.toDate,
        branchId: effectiveBranchId,
        branchName,
        legalEntityId: entityScope.legalEntityId,
        legalEntityRfc: entityScope.legalEntityRfc,
        legalEntityName: entityScope.legalEntityName,
      });
    });
  } catch (error) {
    if (isApiError(error)) throw error;
    if (error instanceof ZodError) {
      throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa los parámetros de determinación de impuestos.");
    }
    throw ApiError.internal("No se pudo calcular la determinación de IVA y retenciones.");
  }
}
