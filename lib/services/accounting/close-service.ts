import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import { ApiError, isApiError } from "@/lib/api/error";
import {
  accountingAccounts,
  accountingEvents,
  accountingInventoryValuations,
  accountingJournals,
  accountingOpenings,
  accountingPeriodCloses,
  branches,
  financialPeriods,
  legalEntities,
  pnlSnapshots,
  users,
} from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { getRoleScope } from "@/lib/rbac/resource-scope";
import { logDataAccess } from "@/lib/security/audit";
import { freezePnLPeriodIn } from "@/lib/services/pnl-snapshot-service";
import { insertJournalLines, postInTransaction } from "./journal-service";
import { resolveDefaultLegalEntityIn, validateBranchAndLegalEntityIn } from "./legal-entity-service";

export interface CloseContext {
  companyId: string;
  actorId: string;
  role: Role;
}

export interface CloseBlockerItem {
  id: string;
  reference: string;
  date: string | null;
  reason: string;
}

export interface CloseBlocker {
  code:
    | "DRAFT_JOURNALS"
    | "PENDING_EVENTS"
    | "PENDING_INVENTORY_VALUATIONS"
    | "UNBALANCED_JOURNALS"
    | "OPENING_OVERLAP";
  count: number;
  message: string;
  items: CloseBlockerItem[];
}

export interface TrialBalanceSnapshotRow {
  accountId: string;
  code: string;
  name: string;
  kind: "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
  normalBalance: "DEBIT" | "CREDIT";
  openingDebitCents: number;
  openingCreditCents: number;
  periodDebitCents: number;
  periodCreditCents: number;
  closingDebitCents: number;
  closingCreditCents: number;
}

type Tx = Parameters<Parameters<typeof withCompanyContext>[1]>[0];

const periodInputSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  legalEntityId: z.uuid().nullable().optional(),
});

const reopenInputSchema = periodInputSchema.extend({
  reason: z.string().trim().min(5, "El motivo de reapertura debe tener al menos 5 caracteres.").max(500),
});

export function monthBounds(year: number, month: number) {
  const monthStr = String(month).padStart(2, "0");
  const periodStart = `${year}-${monthStr}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const periodEnd = `${year}-${monthStr}-${String(lastDay).padStart(2, "0")}`;
  return { periodStart, periodEnd, monthStr };
}

function databaseCode(error: unknown) {
  let current = error;
  for (let depth = 0; depth < 8 && current && typeof current === "object"; depth++) {
    if ("code" in current && typeof current.code === "string") return current.code;
    current = "cause" in current ? current.cause : null;
  }
}

function mapCloseError(error: unknown, fallback: string): never {
  if (isApiError(error)) throw error;
  if (error instanceof ZodError) {
    throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa los datos del cierre financiero.");
  }
  const code = databaseCode(error);
  if (code === "23505") throw ApiError.conflict("Ya existe una versión de cierre activa para este periodo.");
  if (code === "23514") {
    const message = error instanceof Error ? error.message : fallback;
    throw ApiError.conflict(message);
  }
  if (["40001", "40P01", "0A000"].includes(code ?? "")) {
    throw ApiError.conflict("Repite la operación en una transacción READ COMMITTED.");
  }
  throw ApiError.internal(fallback);
}

async function authorizeCloseActor(
  tx: Tx,
  ctx: CloseContext,
  action: "read" | "publish" | "reverse",
) {
  if (getRoleScope(ctx.role) !== "COMPANY" || !hasPermission(ctx.role, "accounting", action)) {
    throw ApiError.forbidden(
      action === "reverse"
        ? "No tienes permiso para reabrir periodos contables cerrados."
        : "No tienes permiso para operar el cierre contable.",
    );
  }
  const [actor] = await tx
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(
      and(
        eq(users.id, ctx.actorId),
        eq(users.companyId, ctx.companyId),
        eq(users.role, ctx.role),
        eq(users.active, true),
        isNull(users.deletedAt),
      ),
    )
    .limit(1);
  if (!actor) {
    throw ApiError.forbidden("El actor no está activo en esta empresa con ese permiso.");
  }
  return actor;
}

/**
 * Evalúa pendientes bloqueantes que impiden el cierre definitivo del periodo.
 * No oculta diferencias ni publica borradores automáticamente.
 */
export async function getPeriodCloseBlockersIn(
  tx: Tx,
  companyId: string,
  year: number,
  month: number,
  legalEntityId?: string | null,
): Promise<CloseBlocker[]> {
  const { periodStart, periodEnd } = monthBounds(year, month);
  const blockers: CloseBlocker[] = [];

  let entityBranchIds: string[] | null = null;
  let isDefaultEntity = true;
  if (legalEntityId) {
    const [entityRow] = await tx
      .select({ isDefault: legalEntities.isDefault })
      .from(legalEntities)
      .where(and(eq(legalEntities.companyId, companyId), eq(legalEntities.id, legalEntityId)))
      .limit(1);
    isDefaultEntity = entityRow?.isDefault ?? false;
    const entityBranches = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, companyId), eq(branches.legalEntityId, legalEntityId)));
    entityBranchIds = entityBranches.map((b) => b.id);
  }

  const draftJournals = await tx
    .select({
      id: accountingJournals.id,
      accountingDate: accountingJournals.accountingDate,
      description: accountingJournals.description,
    })
    .from(accountingJournals)
    .where(
      and(
        eq(accountingJournals.companyId, companyId),
        legalEntityId ? eq(accountingJournals.legalEntityId, legalEntityId) : undefined,
        eq(accountingJournals.status, "DRAFT"),
        gte(accountingJournals.accountingDate, periodStart),
        lte(accountingJournals.accountingDate, periodEnd),
      ),
    )
    .limit(20);

  if (draftJournals.length > 0) {
    blockers.push({
      code: "DRAFT_JOURNALS",
      count: draftJournals.length,
      message: `Hay ${draftJournals.length} póliza(s) en borrador dentro de ${year}-${String(month).padStart(2, "0")}; publícalas o descártalas antes de cerrar.`,
      items: draftJournals.map(j => ({
        id: j.id,
        reference: j.description,
        date: j.accountingDate,
        reason: "Póliza en estado DRAFT.",
      })),
    });
  }

  const endTimestamp = new Date(`${periodEnd}T23:59:59.999Z`);
  const eventBranchFilter = legalEntityId
    ? entityBranchIds && entityBranchIds.length > 0
      ? isDefaultEntity
        ? or(inArray(accountingEvents.branchId, entityBranchIds), isNull(accountingEvents.branchId))
        : inArray(accountingEvents.branchId, entityBranchIds)
      : isDefaultEntity
        ? isNull(accountingEvents.branchId)
        : sql`false`
    : undefined;

  const pendingEvents = await tx
    .select({
      id: accountingEvents.id,
      sourceType: accountingEvents.sourceType,
      sourceId: accountingEvents.sourceId,
      accountingDate: accountingEvents.accountingDate,
      lastError: accountingEvents.lastError,
    })
    .from(accountingEvents)
    .where(
      and(
        eq(accountingEvents.companyId, companyId),
        eq(accountingEvents.status, "PENDING"),
        eventBranchFilter,
        or(
          and(
            gte(accountingEvents.accountingDate, periodStart),
            lte(accountingEvents.accountingDate, periodEnd),
          ),
          and(isNull(accountingEvents.accountingDate), lte(accountingEvents.createdAt, endTimestamp)),
        ),
      ),
    )
    .limit(20);

  if (pendingEvents.length > 0) {
    blockers.push({
      code: "PENDING_EVENTS",
      count: pendingEvents.length,
      message: `Hay ${pendingEvents.length} evento(s) contable(s) pendiente(s) en ${year}-${String(month).padStart(2, "0")}.`,
      items: pendingEvents.map(e => ({
        id: e.id,
        reference: `${e.sourceType}:${e.sourceId}`,
        date: e.accountingDate,
        reason: e.lastError ?? "Pendiente de contabilización.",
      })),
    });
  }

  const valuationBranchFilter = legalEntityId
    ? entityBranchIds && entityBranchIds.length > 0
      ? inArray(accountingInventoryValuations.branchId, entityBranchIds)
      : sql`false`
    : undefined;

  const pendingValuations = await tx
    .select({
      movementId: accountingInventoryValuations.movementId,
      kind: accountingInventoryValuations.kind,
      accountingDate: accountingInventoryValuations.accountingDate,
      pendingReason: accountingInventoryValuations.pendingReason,
    })
    .from(accountingInventoryValuations)
    .where(
      and(
        eq(accountingInventoryValuations.companyId, companyId),
        isNull(accountingInventoryValuations.amountCents),
        lte(accountingInventoryValuations.accountingDate, periodEnd),
        valuationBranchFilter,
      ),
    )
    .limit(20);

  if (pendingValuations.length > 0) {
    blockers.push({
      code: "PENDING_INVENTORY_VALUATIONS",
      count: pendingValuations.length,
      message: `Hay ${pendingValuations.length} movimiento(s) de inventario sin costo valorado hasta ${periodEnd}.`,
      items: pendingValuations.map(v => ({
        id: v.movementId,
        reference: `INVENTORY:${v.kind}`,
        date: v.accountingDate,
        reason: v.pendingReason ?? "Falta valoración de costo congelada.",
      })),
    });
  }

  const entitySqlFilter = legalEntityId ? sql`AND j.legal_entity_id = ${legalEntityId}` : sql``;
  const unbalanced = await tx.execute<{
    id: string;
    number: number | null;
    accounting_date: string;
    debit: string;
    credit: string;
  }>(sql`
    SELECT j.id, j.number, j.accounting_date::text AS accounting_date,
      coalesce(sum(l.debit_cents), 0)::text AS debit,
      coalesce(sum(l.credit_cents), 0)::text AS credit
    FROM accounting_journals j
    LEFT JOIN accounting_journal_lines l ON l.company_id = j.company_id AND l.journal_id = j.id
    WHERE j.company_id = ${companyId}
      AND j.status = 'POSTED'
      AND j.accounting_date BETWEEN ${periodStart} AND ${periodEnd}
      ${entitySqlFilter}
    GROUP BY j.id, j.number, j.accounting_date
    HAVING coalesce(sum(l.debit_cents), 0) <> coalesce(sum(l.credit_cents), 0)
    LIMIT 10
  `);

  if (unbalanced.rows.length > 0) {
    blockers.push({
      code: "UNBALANCED_JOURNALS",
      count: unbalanced.rows.length,
      message: `Se detectaron ${unbalanced.rows.length} póliza(s) descuadrada(s) en el periodo.`,
      items: unbalanced.rows.map(r => ({
        id: r.id,
        reference: `Póliza #${r.number ?? "?"}`,
        date: r.accounting_date,
        reason: `Cargos (${r.debit}) difieren de abonos (${r.credit}).`,
      })),
    });
  }

  const [opening] = await tx
    .select({ id: accountingOpenings.id, openingDate: accountingOpenings.openingDate, journalId: accountingOpenings.journalId })
    .from(accountingOpenings)
    .where(
      and(
        eq(accountingOpenings.companyId, companyId),
        legalEntityId ? eq(accountingOpenings.legalEntityId, legalEntityId) : undefined,
        lte(accountingOpenings.openingDate, periodEnd),
      ),
    )
    .limit(1);

  if (opening) {
    const overlap = await tx
      .select({ id: accountingJournals.id, accountingDate: accountingJournals.accountingDate, description: accountingJournals.description })
      .from(accountingJournals)
      .where(
        and(
          eq(accountingJournals.companyId, companyId),
          legalEntityId ? eq(accountingJournals.legalEntityId, legalEntityId) : undefined,
          eq(accountingJournals.status, "POSTED"),
          lte(accountingJournals.accountingDate, opening.openingDate),
          sql`${accountingJournals.id} <> ${opening.journalId}`,
        ),
      )
      .limit(10);
    if (overlap.length > 0) {
      blockers.push({
        code: "OPENING_OVERLAP",
        count: overlap.length,
        message: `Hay ${overlap.length} póliza(s) publicada(s) en o antes de la fecha de apertura (${opening.openingDate}).`,
        items: overlap.map(j => ({
          id: j.id,
          reference: j.description,
          date: j.accountingDate,
          reason: "Solapa con la póliza de apertura.",
        })),
      });
    }
  }

  return blockers;
}

async function buildTrialBalanceSnapshotIn(
  tx: Tx,
  companyId: string,
  periodStart: string,
  periodEnd: string,
  legalEntityId?: string | null,
) {
  const entitySqlFilter = legalEntityId ? sql`AND j.legal_entity_id = ${legalEntityId}` : sql``;
  const summaryResult = await tx.execute<{
    journal_count: number;
    max_number: number;
    total_debit: string;
    total_credit: string;
  }>(sql`
    SELECT
      count(DISTINCT j.id)::int AS journal_count,
      coalesce(max(j.number), 0)::int AS max_number,
      coalesce(sum(l.debit_cents), 0)::text AS total_debit,
      coalesce(sum(l.credit_cents), 0)::text AS total_credit
    FROM accounting_journals j
    LEFT JOIN accounting_journal_lines l ON l.company_id = j.company_id AND l.journal_id = j.id
    WHERE j.company_id = ${companyId}
      AND j.status = 'POSTED'
      AND j.accounting_date BETWEEN ${periodStart} AND ${periodEnd}
      ${entitySqlFilter}
  `);
  const summary = summaryResult.rows[0] ?? {
    journal_count: 0,
    max_number: 0,
    total_debit: "0",
    total_credit: "0",
  };

  const rowsResult = await tx.execute<{
    account_id: string;
    code: string;
    name: string;
    kind: TrialBalanceSnapshotRow["kind"];
    normal_balance: TrialBalanceSnapshotRow["normalBalance"];
    opening_debit: string;
    opening_credit: string;
    period_debit: string;
    period_credit: string;
  }>(sql`
    SELECT
      a.id AS account_id,
      a.code,
      a.name,
      a.kind,
      a.normal_balance,
      coalesce(sum(CASE WHEN j.id IS NOT NULL AND j.accounting_date < ${periodStart} THEN l.debit_cents ELSE 0 END), 0)::text AS opening_debit,
      coalesce(sum(CASE WHEN j.id IS NOT NULL AND j.accounting_date < ${periodStart} THEN l.credit_cents ELSE 0 END), 0)::text AS opening_credit,
      coalesce(sum(CASE WHEN j.id IS NOT NULL AND j.accounting_date >= ${periodStart} AND j.accounting_date <= ${periodEnd} THEN l.debit_cents ELSE 0 END), 0)::text AS period_debit,
      coalesce(sum(CASE WHEN j.id IS NOT NULL AND j.accounting_date >= ${periodStart} AND j.accounting_date <= ${periodEnd} THEN l.credit_cents ELSE 0 END), 0)::text AS period_credit
    FROM accounting_accounts a
    LEFT JOIN accounting_journal_lines l ON l.company_id = a.company_id AND l.account_id = a.id
    LEFT JOIN accounting_journals j ON j.company_id = l.company_id AND j.id = l.journal_id
      AND j.status = 'POSTED' AND j.accounting_date <= ${periodEnd}
      ${entitySqlFilter}
    WHERE a.company_id = ${companyId}
    GROUP BY a.id, a.code, a.name, a.kind, a.normal_balance
    HAVING coalesce(sum(CASE WHEN j.id IS NOT NULL THEN l.debit_cents ELSE 0 END), 0) <> 0
        OR coalesce(sum(CASE WHEN j.id IS NOT NULL THEN l.credit_cents ELSE 0 END), 0) <> 0
    ORDER BY a.code ASC
  `);

  const trialBalance: TrialBalanceSnapshotRow[] = rowsResult.rows.map(r => {
    const openingDebitCents = Number(r.opening_debit);
    const openingCreditCents = Number(r.opening_credit);
    const periodDebitCents = Number(r.period_debit);
    const periodCreditCents = Number(r.period_credit);
    return {
      accountId: r.account_id,
      code: r.code,
      name: r.name,
      kind: r.kind,
      normalBalance: r.normal_balance,
      openingDebitCents,
      openingCreditCents,
      periodDebitCents,
      periodCreditCents,
      closingDebitCents: openingDebitCents + periodDebitCents,
      closingCreditCents: openingCreditCents + periodCreditCents,
    };
  });

  return {
    journalCount: Number(summary.journal_count),
    maxJournalNumber: Number(summary.max_number),
    totalDebitCents: Number(summary.total_debit),
    totalCreditCents: Number(summary.total_credit),
    trialBalance,
  };
}

/**
 * Cierra el periodo contable y congela el snapshot P&L y balanza dentro de una
 * sola transacción protegida por el lock compartido 505 (serializado contra
 * publicación concurrente de pólizas).
 */
export async function closeAccountingPeriodIn(
  tx: Tx,
  params: { companyId: string; year: number; month: number; closedBy: string; legalEntityId?: string | null },
) {
  const { companyId, year, month, closedBy } = params;
  // Shared lock 505 serializes period close against concurrent journal posting.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${companyId}, 505))`);

  const legalEntityId = params.legalEntityId
    ? await validateBranchAndLegalEntityIn(tx, companyId, null, params.legalEntityId)
    : (await resolveDefaultLegalEntityIn(tx, companyId)).id;

  let [period] = await tx
    .select()
    .from(financialPeriods)
    .where(
      and(
        eq(financialPeriods.companyId, companyId),
        eq(financialPeriods.legalEntityId, legalEntityId),
        eq(financialPeriods.year, year),
        eq(financialPeriods.month, month),
      ),
    )
    .limit(1)
    .for("update");

  if (!period) {
    [period] = await tx
      .insert(financialPeriods)
      .values({ companyId, legalEntityId, year, month, status: "OPEN", closeVersion: 0 })
      .returning();
  }

  if (period.status === "CLOSED") {
    const [activeClose] = await tx
      .select()
      .from(accountingPeriodCloses)
      .where(
        and(
          eq(accountingPeriodCloses.companyId, companyId),
          eq(accountingPeriodCloses.legalEntityId, legalEntityId),
          eq(accountingPeriodCloses.year, year),
          eq(accountingPeriodCloses.month, month),
          eq(accountingPeriodCloses.status, "ACTIVE"),
        ),
      )
      .limit(1);
    return { period, close: activeClose ?? null, alreadyClosed: true };
  }

  const blockers = await getPeriodCloseBlockersIn(tx, companyId, year, month, legalEntityId);
  if (blockers.length > 0) {
    throw ApiError.conflict(blockers.map(b => b.message).join(" "), { blockers });
  }

  const { periodStart, periodEnd } = monthBounds(year, month);
  const tb = await buildTrialBalanceSnapshotIn(tx, companyId, periodStart, periodEnd, legalEntityId);
  if (tb.totalDebitCents !== tb.totalCreditCents) {
    throw ApiError.conflict("Los cargos y abonos del periodo no cuadran; el cierre se aborta.");
  }

  const maxRow = await tx.execute<{ max_version: number }>(sql`
    SELECT coalesce(max(version), 0)::int AS max_version
    FROM accounting_period_closes
    WHERE company_id = ${companyId}
      AND legal_entity_id = ${legalEntityId}
      AND year = ${year}
      AND month = ${month}
  `);
  const nextVersion = Number(maxRow.rows[0]?.max_version ?? 0) + 1;

  // Freeze P&L inside the same transaction so any snapshot error rolls back the close.
  const freeze = await freezePnLPeriodIn(tx, companyId, periodStart, periodEnd, closedBy, {
    closeVersion: nextVersion,
  });

  const [close] = await tx
    .insert(accountingPeriodCloses)
    .values({
      companyId,
      legalEntityId,
      periodId: period.id,
      year,
      month,
      version: nextVersion,
      status: "ACTIVE",
      journalCount: tb.journalCount,
      maxJournalNumber: tb.maxJournalNumber,
      totalDebitCents: tb.totalDebitCents,
      totalCreditCents: tb.totalCreditCents,
      trialBalance: tb.trialBalance as unknown as Record<string, unknown>[],
      pnlSnapshot: freeze.rows ?? [],
      closedBy,
    })
    .returning();

  await tx
    .update(pnlSnapshots)
    .set({ accountingCloseId: close.id, closeVersion: nextVersion })
    .where(
      and(
        eq(pnlSnapshots.companyId, companyId),
        eq(pnlSnapshots.periodStart, periodStart),
        eq(pnlSnapshots.periodEnd, periodEnd),
      ),
    );

  const [updatedPeriod] = await tx
    .update(financialPeriods)
    .set({
      status: "CLOSED",
      closeVersion: nextVersion,
      closedAt: close.closedAt,
      closedBy,
      updatedAt: new Date(),
    })
    .where(eq(financialPeriods.id, period.id))
    .returning();

  return { period: updatedPeriod, close, alreadyClosed: false };
}

export async function closeAccountingPeriod(
  ctx: CloseContext,
  input: { year: number; month: number; legalEntityId?: string | null },
) {
  try {
    const parsed = periodInputSchema.parse(input);
    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeCloseActor(tx, ctx, "publish");
      return closeAccountingPeriodIn(tx, {
        companyId: ctx.companyId,
        year: parsed.year,
        month: parsed.month,
        closedBy: ctx.actorId,
        legalEntityId: parsed.legalEntityId ?? null,
      });
    });
  } catch (error) {
    return mapCloseError(error, "No se pudo cerrar el periodo contable.");
  }
}

export async function reopenAccountingPeriodIn(
  tx: Tx,
  params: { companyId: string; year: number; month: number; reopenedBy: string; reason: string; legalEntityId?: string | null },
) {
  const { companyId, year, month, reopenedBy, reason } = params;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${companyId}, 505))`);

  const legalEntityId = params.legalEntityId
    ? await validateBranchAndLegalEntityIn(tx, companyId, null, params.legalEntityId)
    : (await resolveDefaultLegalEntityIn(tx, companyId)).id;

  const [period] = await tx
    .select()
    .from(financialPeriods)
    .where(
      and(
        eq(financialPeriods.companyId, companyId),
        eq(financialPeriods.legalEntityId, legalEntityId),
        eq(financialPeriods.year, year),
        eq(financialPeriods.month, month),
      ),
    )
    .limit(1)
    .for("update");

  if (!period || period.status !== "CLOSED") {
    throw ApiError.conflict(`El periodo ${year}-${String(month).padStart(2, "0")} no está cerrado.`);
  }

  const now = new Date();
  const [superseded] = await tx
    .update(accountingPeriodCloses)
    .set({
      status: "SUPERSEDED",
      reopenedBy,
      reopenedAt: now,
      reopenReason: reason,
    })
    .where(
      and(
        eq(accountingPeriodCloses.companyId, companyId),
        eq(accountingPeriodCloses.legalEntityId, legalEntityId),
        eq(accountingPeriodCloses.year, year),
        eq(accountingPeriodCloses.month, month),
        eq(accountingPeriodCloses.status, "ACTIVE"),
      ),
    )
    .returning();

  const [updatedPeriod] = await tx
    .update(financialPeriods)
    .set({
      status: "OPEN",
      closedAt: null,
      closedBy: null,
      reopenedAt: now,
      reopenedBy,
      reopenReason: reason,
      updatedAt: now,
    })
    .where(eq(financialPeriods.id, period.id))
    .returning();

  return { period: updatedPeriod, supersededClose: superseded ?? null };
}

export async function reopenAccountingPeriod(
  ctx: CloseContext,
  input: { year: number; month: number; reason: string; legalEntityId?: string | null },
) {
  try {
    const parsed = reopenInputSchema.parse(input);
    const result = await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeCloseActor(tx, ctx, "reverse");
      return reopenAccountingPeriodIn(tx, {
        companyId: ctx.companyId,
        year: parsed.year,
        month: parsed.month,
        reopenedBy: ctx.actorId,
        reason: parsed.reason,
        legalEntityId: parsed.legalEntityId ?? null,
      });
    });

    await logDataAccess({
      userId: ctx.actorId,
      companyId: ctx.companyId,
      action: "UPDATE",
      resource: "financial_periods",
      resourceId: `${parsed.year}-${String(parsed.month).padStart(2, "0")}`,
      decision: {
        allowed: true,
        reason: parsed.reason,
      },
    });
    return result;
  } catch (error) {
    return mapCloseError(error, "No se pudo reabrir el periodo contable.");
  }
}

export async function getPeriodCloseBlockers(
  ctx: CloseContext,
  input: { year: number; month: number; legalEntityId?: string | null },
) {
  try {
    const parsed = periodInputSchema.parse(input);
    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeCloseActor(tx, ctx, "read");
      const resolvedEntityId = parsed.legalEntityId
        ? await validateBranchAndLegalEntityIn(tx, ctx.companyId, null, parsed.legalEntityId)
        : (await resolveDefaultLegalEntityIn(tx, ctx.companyId)).id;
      return getPeriodCloseBlockersIn(tx, ctx.companyId, parsed.year, parsed.month, resolvedEntityId);
    });
  } catch (error) {
    return mapCloseError(error, "No se pudieron consultar los pendientes del periodo.");
  }
}

export async function listPeriodCloseVersions(
  ctx: CloseContext,
  input: { year: number; month: number; legalEntityId?: string | null },
) {
  try {
    const parsed = periodInputSchema.parse(input);
    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeCloseActor(tx, ctx, "read");
      const resolvedEntityId = parsed.legalEntityId
        ? await validateBranchAndLegalEntityIn(tx, ctx.companyId, null, parsed.legalEntityId)
        : (await resolveDefaultLegalEntityIn(tx, ctx.companyId)).id;
      return tx
        .select()
        .from(accountingPeriodCloses)
        .where(
          and(
            eq(accountingPeriodCloses.companyId, ctx.companyId),
            eq(accountingPeriodCloses.legalEntityId, resolvedEntityId),
            eq(accountingPeriodCloses.year, parsed.year),
            eq(accountingPeriodCloses.month, parsed.month),
          ),
        )
        .orderBy(desc(accountingPeriodCloses.version));
    });
  } catch (error) {
    return mapCloseError(error, "No se pudieron consultar las versiones del cierre.");
  }
}

export const annualCloseInputSchema = z
  .object({
    year: z.number().int().min(2000).max(2100),
    retainedEarningsAccountId: z.uuid(),
    legalEntityId: z.uuid().nullable().optional(),
    dryRun: z.boolean().default(false),
  })
  .strict();

export interface AnnualCloseAccountBalance {
  accountId: string;
  code: string;
  name: string;
  kind: "INCOME" | "EXPENSE";
  debitCents: number;
  creditCents: number;
}

export interface AnnualCloseJournalLine {
  accountId: string;
  costCenterId: null;
  debitCents: number;
  creditCents: number;
  memo: string;
}

/**
 * Pure builder for annual closing journal lines (`YYYY-12-31`):
 * zeroes every INCOME and EXPENSE account balance for the fiscal year
 * and transfers the net profit/loss to `retainedEarningsAccountId` (EQUITY).
 */
export function buildAnnualClosingLines(
  balances: readonly AnnualCloseAccountBalance[],
  retainedEarningsAccountId: string,
  year: number,
): { lines: AnnualCloseJournalLine[]; netIncomeCents: number } {
  const lines: AnnualCloseJournalLine[] = [];
  let totalDebit = 0;
  let totalCredit = 0;

  for (const row of balances) {
    const netCredit = row.creditCents - row.debitCents;
    if (netCredit === 0) continue;
    const memo = `Cierre anual ${year}: cancelación ${row.code} ${row.name}`.slice(0, 200);
    if (netCredit > 0) {
      // Account has credit balance (e.g., INCOME) -> Debit to zero it
      lines.push({
        accountId: row.accountId,
        costCenterId: null,
        debitCents: netCredit,
        creditCents: 0,
        memo,
      });
      totalDebit += netCredit;
    } else {
      // Account has debit balance (e.g., EXPENSE) -> Credit to zero it
      const amount = -netCredit;
      lines.push({
        accountId: row.accountId,
        costCenterId: null,
        debitCents: 0,
        creditCents: amount,
        memo,
      });
      totalCredit += amount;
    }
  }

  // netIncomeCents > 0 means Income > Expense (totalDebit > totalCredit), so we Credit Equity
  const netIncomeCents = totalDebit - totalCredit;
  if (netIncomeCents > 0) {
    lines.push({
      accountId: retainedEarningsAccountId,
      costCenterId: null,
      debitCents: 0,
      creditCents: netIncomeCents,
      memo: `Cierre anual ${year}: utilidad neta del ejercicio`,
    });
  } else if (netIncomeCents < 0) {
    lines.push({
      accountId: retainedEarningsAccountId,
      costCenterId: null,
      debitCents: -netIncomeCents,
      creditCents: 0,
      memo: `Cierre anual ${year}: pérdida neta del ejercicio`,
    });
  }

  return { lines, netIncomeCents };
}

/**
 * Fase 3.3 — Asistente de Cierre Anual.
 * Exige los 12 meses cerrados (ACTIVE), salda INCOME y EXPENSE al YYYY-12-31
 * contra la cuenta de EQUITY indicada con sourceType = 'ANNUAL_CLOSE'.
 */
export async function generateAnnualClosingJournal(
  ctx: CloseContext,
  rawInput: z.input<typeof annualCloseInputSchema>,
) {
  try {
    const input = annualCloseInputSchema.parse(rawInput);
    const closingDate = `${input.year}-12-31`;
    const yearStart = `${input.year}-01-01`;

    const result = await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeCloseActor(tx, ctx, input.dryRun ? "read" : "publish");
      if (!input.dryRun) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.companyId}, 505))`);
      }

      const resolvedLegalEntityId = await validateBranchAndLegalEntityIn(
        tx,
        ctx.companyId,
        null,
        input.legalEntityId ?? null,
      );
      const annualSourceId = `${input.year}:${resolvedLegalEntityId}`;

      const [existing] = await tx
        .select()
        .from(accountingJournals)
        .where(
          and(
            eq(accountingJournals.companyId, ctx.companyId),
            eq(accountingJournals.legalEntityId, resolvedLegalEntityId),
            eq(accountingJournals.sourceType, "ANNUAL_CLOSE"),
            or(
              eq(accountingJournals.sourceId, annualSourceId),
              eq(accountingJournals.sourceId, String(input.year)),
            ),
            eq(accountingJournals.status, "POSTED"),
          ),
        )
        .limit(1);
      if (existing) {
        return {
          alreadyClosed: true,
          dryRun: input.dryRun,
          year: input.year,
          legalEntityId: resolvedLegalEntityId,
          closingDate,
          openMonths: [] as number[],
          journal: existing,
          netIncomeCents: 0,
          lineCount: 0,
          lines: [] as AnnualCloseJournalLine[],
        };
      }

      // Require all 12 monthly closes ACTIVE for this legal entity
      const activeCloses = await tx
        .select({ month: accountingPeriodCloses.month })
        .from(accountingPeriodCloses)
        .where(
          and(
            eq(accountingPeriodCloses.companyId, ctx.companyId),
            eq(accountingPeriodCloses.legalEntityId, resolvedLegalEntityId),
            eq(accountingPeriodCloses.year, input.year),
            eq(accountingPeriodCloses.status, "ACTIVE"),
          ),
        );
      const closedMonthSet = new Set(activeCloses.map(r => r.month));
      const openMonths = Array.from({ length: 12 }, (_, i) => i + 1).filter(m => !closedMonthSet.has(m));
      if (openMonths.length > 0) {
        throw ApiError.conflict(
          `El cierre anual ${input.year} requiere los 12 meses cerrados. Meses pendientes: ${openMonths.map(m => String(m).padStart(2, "0")).join(", ")}.`,
        );
      }

      const [equityAcc] = await tx
        .select()
        .from(accountingAccounts)
        .where(
          and(
            eq(accountingAccounts.companyId, ctx.companyId),
            eq(accountingAccounts.id, input.retainedEarningsAccountId),
          ),
        )
        .limit(1);
      if (
        !equityAcc ||
        equityAcc.kind !== "EQUITY" ||
        !equityAcc.active ||
        !equityAcc.postable ||
        equityAcc.validFrom > closingDate ||
        (equityAcc.validTo && equityAcc.validTo < closingDate)
      ) {
        throw ApiError.badRequest(
          "La cuenta de resultado del ejercicio / utilidades acumuladas debe ser de tipo EQUITY, activa, afectable y vigente al 31 de diciembre.",
        );
      }

      const balancesRes = await tx.execute<{
        account_id: string;
        code: string;
        name: string;
        kind: "INCOME" | "EXPENSE";
        debit_cents: string;
        credit_cents: string;
      }>(sql`
        SELECT
          a.id AS account_id,
          a.code,
          a.name,
          a.kind,
          coalesce(sum(l.debit_cents), 0)::text AS debit_cents,
          coalesce(sum(l.credit_cents), 0)::text AS credit_cents
        FROM accounting_journals j
        JOIN accounting_journal_lines l ON l.company_id = j.company_id AND l.journal_id = j.id
        JOIN accounting_accounts a ON a.company_id = l.company_id AND a.id = l.account_id
        WHERE j.company_id = ${ctx.companyId}
          AND j.legal_entity_id = ${resolvedLegalEntityId}
          AND j.status = 'POSTED'
          AND j.accounting_date >= ${yearStart}
          AND j.accounting_date <= ${closingDate}
          AND coalesce(j.source_type, '') <> 'ANNUAL_CLOSE'
          AND a.kind IN ('INCOME', 'EXPENSE')
        GROUP BY a.id, a.code, a.name, a.kind
        ORDER BY a.code ASC
      `);

      const accountBalances: AnnualCloseAccountBalance[] = balancesRes.rows.map(r => ({
        accountId: r.account_id,
        code: r.code,
        name: r.name,
        kind: r.kind,
        debitCents: Number(r.debit_cents),
        creditCents: Number(r.credit_cents),
      }));

      const { lines, netIncomeCents } = buildAnnualClosingLines(
        accountBalances,
        equityAcc.id,
        input.year,
      );

      if (lines.length === 0) {
        throw ApiError.conflict(`No existen saldos de ingresos o gastos pendientes de saldar en ${input.year}.`);
      }

      if (input.dryRun) {
        return {
          alreadyClosed: false,
          dryRun: true,
          year: input.year,
          legalEntityId: resolvedLegalEntityId,
          closingDate,
          openMonths: [] as number[],
          journal: null,
          netIncomeCents,
          lineCount: lines.length,
          lines,
        };
      }

      const [draft] = await tx
        .insert(accountingJournals)
        .values({
          companyId: ctx.companyId,
          legalEntityId: resolvedLegalEntityId,
          accountingDate: closingDate,
          businessDate: closingDate,
          description: `Póliza de cierre anual del ejercicio ${input.year}`,
          currency: "MXN",
          branchId: null,
          sourceType: "ANNUAL_CLOSE",
          sourceId: annualSourceId,
          sourceVersion: 1,
          eventType: null,
          createdBy: ctx.actorId,
          updatedBy: ctx.actorId,
        })
        .returning();
      if (!draft) throw ApiError.internal("No se pudo crear la póliza de cierre anual.");

      await insertJournalLines(tx, ctx.companyId, draft.id, lines);
      const posted = await postInTransaction(
        tx,
        ctx.companyId,
        ctx.actorId,
        draft.id,
        draft.version,
        `Cierre anual del ejercicio ${input.year} trasladado a ${equityAcc.code} ${equityAcc.name}.`,
      );

      return {
        alreadyClosed: false,
        dryRun: false,
        year: input.year,
        legalEntityId: resolvedLegalEntityId,
        closingDate,
        openMonths: [] as number[],
        journal: posted,
        netIncomeCents,
        lineCount: lines.length,
        lines,
      };
    });

    if (!input.dryRun && !result.alreadyClosed && result.journal) {
      await logDataAccess({
        userId: ctx.actorId,
        companyId: ctx.companyId,
        action: "UPDATE",
        resource: "accounting_annual_close",
        resourceId: String(input.year),
        decision: {
          allowed: true,
          reason: `Cierre anual ${input.year} publicado (póliza #${result.journal.number ?? "N/A"}).`,
        },
      });
    }

    return result;
  } catch (error) {
    return mapCloseError(error, "No se pudo ejecutar el cierre anual contable.");
  }
}
