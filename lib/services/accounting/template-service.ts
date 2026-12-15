import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import { ApiError, isApiError } from "@/lib/api/error";
import {
  accountingAccounts,
  accountingRuleEntries,
  accountingRules,
  users,
} from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { getRoleScope } from "@/lib/rbac/resource-scope";
import {
  CASH_FLOW_ROLES,
  SAT_GROUP_CODE_REGEX,
  type AccountCashFlowRole,
} from "./account-service";
import {
  getAccountingTemplate,
  HORECA_MX_NIF_TEMPLATE_ID,
  type AccountingTemplateDefinition,
  type TemplateAccountDef,
  type TemplateRuleDef,
} from "./templates/horeca-mx-nif";

export interface TemplateContext {
  companyId: string;
  actorId: string;
  role: Role;
}

const day = z.iso.date().refine(v => v >= "0001-01-01", "Fecha inválida.");

const accountOverrideSchema = z
  .object({
    code: z.string().trim().toUpperCase().min(1).max(32),
    name: z.string().trim().min(1).max(160).optional(),
    satGroupCode: z
      .string()
      .trim()
      .regex(SAT_GROUP_CODE_REGEX, "Código SAT inválido.")
      .nullable()
      .optional(),
    cashFlowRole: z.enum(CASH_FLOW_ROLES).nullable().optional(),
  })
  .strict();

export const applyTemplateSchema = z
  .object({
    templateId: z.string().trim().min(1).max(64).default(HORECA_MX_NIF_TEMPLATE_ID),
    mode: z.enum(["EMPTY_ONLY", "MERGE"]).default("MERGE"),
    dryRun: z.boolean().default(true),
    applyRules: z.boolean().default(true),
    effectiveFrom: day.optional(),
    validFrom: day.optional(),
    excludedAccountCodes: z.array(z.string().trim().toUpperCase()).max(300).default([]),
    excludedRuleEvents: z.array(z.string().trim().toUpperCase()).max(50).default([]),
    accountOverrides: z.array(accountOverrideSchema).max(300).default([]),
  })
  .strict();

export interface PlannedAccount extends TemplateAccountDef {
  status: "CREATE" | "SKIP_EXISTING" | "SKIP_EXCLUDED";
}

export interface PlannedRule {
  code: string;
  name: string;
  eventType: string;
  notes: string;
  entries: { role: string; accountCode: string; required: boolean }[];
  status: "CREATE" | "SKIP_EXISTING" | "SKIP_EXCLUDED" | "SKIP_MISSING_ACCOUNTS";
  reason?: string;
}

export interface TemplatePlanResult {
  template: { id: string; name: string; version: string; description: string };
  mode: "EMPTY_ONLY" | "MERGE";
  effectiveFrom: string;
  validFrom: string;
  existingAccountCount: number;
  accounts: PlannedAccount[];
  rules: PlannedRule[];
  summary: {
    accountsToCreate: number;
    accountsSkippedExisting: number;
    accountsExcluded: number;
    rulesToCreate: number;
    rulesSkippedExisting: number;
    rulesSkippedOther: number;
  };
}

export interface ApplyTemplateResponse extends TemplatePlanResult {
  dryRun: boolean;
  applied: {
    accountsCreated: number;
    rulesCreated: number;
  };
}

function todayMx(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/**
 * Pure deterministic planner for previewing and executing template application.
 * Guarantees idempotency: existing codes and active rule eventTypes are never overwritten.
 */
export function planTemplateApplication(
  template: AccountingTemplateDefinition,
  existingAccountCodes: ReadonlySet<string>,
  existingRuleEventTypes: ReadonlySet<string>,
  existingRuleCodes: ReadonlySet<string>,
  input: z.output<typeof applyTemplateSchema>,
): TemplatePlanResult {
  const effectiveFrom = input.effectiveFrom ?? todayMx();
  const validFrom = input.validFrom ?? effectiveFrom;
  const excludedCodes = new Set(input.excludedAccountCodes);
  const excludedEvents = new Set(input.excludedRuleEvents);
  const overrides = new Map(input.accountOverrides.map(o => [o.code, o]));

  const accounts: PlannedAccount[] = template.accounts.map(acc => {
    const ov = overrides.get(acc.code);
    const merged: TemplateAccountDef = {
      ...acc,
      name: ov?.name ?? acc.name,
      satGroupCode: ov?.satGroupCode !== undefined ? (ov.satGroupCode ?? acc.satGroupCode) : acc.satGroupCode,
      cashFlowRole: (ov?.cashFlowRole ?? acc.cashFlowRole) as AccountCashFlowRole,
    };

    if (existingAccountCodes.has(acc.code)) {
      return { ...merged, status: "SKIP_EXISTING" };
    }
    if (excludedCodes.has(acc.code)) {
      return { ...merged, status: "SKIP_EXCLUDED" };
    }
    return { ...merged, status: "CREATE" };
  });

  const availableAfterApply = new Set<string>(existingAccountCodes);
  for (const a of accounts) {
    if (a.status === "CREATE") availableAfterApply.add(a.code);
  }

  const rules: PlannedRule[] = template.rules.map((rule: TemplateRuleDef) => {
    if (!input.applyRules || excludedEvents.has(rule.eventType)) {
      return {
        code: rule.code,
        name: rule.name,
        eventType: rule.eventType,
        notes: rule.notes,
        entries: rule.entries,
        status: "SKIP_EXCLUDED",
        reason: "Excluida por selección del usuario.",
      };
    }
    if (existingRuleEventTypes.has(rule.eventType) || existingRuleCodes.has(rule.code)) {
      return {
        code: rule.code,
        name: rule.name,
        eventType: rule.eventType,
        notes: rule.notes,
        entries: rule.entries,
        status: "SKIP_EXISTING",
        reason: "Ya existe una regla configurada para esta operación.",
      };
    }

    const resolvedEntries = rule.entries.filter(e => availableAfterApply.has(e.accountCode));
    const missingRequired = rule.entries.filter(e => e.required && !availableAfterApply.has(e.accountCode));
    if (missingRequired.length > 0 || resolvedEntries.length === 0) {
      return {
        code: rule.code,
        name: rule.name,
        eventType: rule.eventType,
        notes: rule.notes,
        entries: resolvedEntries,
        status: "SKIP_MISSING_ACCOUNTS",
        reason: `Faltan cuentas requeridas (${missingRequired.map(m => m.accountCode).join(", ")}).`,
      };
    }

    return {
      code: rule.code,
      name: rule.name,
      eventType: rule.eventType,
      notes: rule.notes,
      entries: resolvedEntries,
      status: "CREATE",
    };
  });

  return {
    template: {
      id: template.id,
      name: template.name,
      version: template.version,
      description: template.description,
    },
    mode: input.mode,
    effectiveFrom,
    validFrom,
    existingAccountCount: existingAccountCodes.size,
    accounts,
    rules,
    summary: {
      accountsToCreate: accounts.filter(a => a.status === "CREATE").length,
      accountsSkippedExisting: accounts.filter(a => a.status === "SKIP_EXISTING").length,
      accountsExcluded: accounts.filter(a => a.status === "SKIP_EXCLUDED").length,
      rulesToCreate: rules.filter(r => r.status === "CREATE").length,
      rulesSkippedExisting: rules.filter(r => r.status === "SKIP_EXISTING").length,
      rulesSkippedOther: rules.filter(r => r.status === "SKIP_EXCLUDED" || r.status === "SKIP_MISSING_ACCOUNTS").length,
    },
  };
}

export async function applyAccountingTemplate(
  ctx: TemplateContext,
  rawInput: z.input<typeof applyTemplateSchema>,
): Promise<ApplyTemplateResponse> {
  try {
    if (!hasPermission(ctx.role, "settings", "update")) {
      throw ApiError.forbidden("No tienes permiso para aplicar plantillas contables.");
    }
    if (getRoleScope(ctx.role) !== "COMPANY") {
      throw ApiError.forbidden("Aplicar una plantilla contable requiere alcance de empresa.");
    }
    const principal = z
      .object({ companyId: z.uuid(), actorId: z.string().trim().min(1).max(160) })
      .parse({ companyId: ctx.companyId, actorId: ctx.actorId });
    const input = applyTemplateSchema.parse(rawInput);

    const template = getAccountingTemplate(input.templateId);
    if (!template) {
      throw ApiError.notFound(`Plantilla contable '${input.templateId}' no encontrada.`);
    }

    return await withCompanyContext(principal, async tx => {
      const [actor] = await tx
        .select({ id: users.id })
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
      if (!actor) {
        throw ApiError.forbidden("El actor no está activo en esta empresa con ese permiso.");
      }

      if (!input.dryRun) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${principal.companyId}, 505))`);
      }

      const existingAccounts = await tx
        .select({ id: accountingAccounts.id, code: accountingAccounts.code })
        .from(accountingAccounts)
        .where(eq(accountingAccounts.companyId, principal.companyId))
        .orderBy(asc(accountingAccounts.code));

      if (input.mode === "EMPTY_ONLY" && existingAccounts.length > 0 && !input.dryRun) {
        throw ApiError.conflict(
          "El catálogo ya tiene cuentas registradas. Selecciona modo combinar (MERGE) para agregar solo las faltantes sin sobrescribir.",
        );
      }

      const existingRules = await tx
        .select({
          code: accountingRules.code,
          eventType: accountingRules.eventType,
        })
        .from(accountingRules)
        .where(eq(accountingRules.companyId, principal.companyId));

      const accountIdByCode = new Map(existingAccounts.map(a => [a.code, a.id]));
      const existingAccountCodes = new Set(existingAccounts.map(a => a.code));
      const existingRuleEvents = new Set(existingRules.map(r => r.eventType));
      const existingRuleCodes = new Set(existingRules.map(r => r.code));

      const plan = planTemplateApplication(
        template,
        existingAccountCodes,
        existingRuleEvents,
        existingRuleCodes,
        input,
      );

      if (input.dryRun) {
        return {
          ...plan,
          dryRun: true,
          applied: { accountsCreated: 0, rulesCreated: 0 },
        };
      }

      let accountsCreated = 0;
      const toCreate = plan.accounts.filter(a => a.status === "CREATE");
      const parents = toCreate.filter(a => a.parentCode === null);
      const children = toCreate.filter(a => a.parentCode !== null);

      for (const acc of [...parents, ...children]) {
        const parentId = acc.parentCode ? (accountIdByCode.get(acc.parentCode) ?? null) : null;
        const [inserted] = await tx
          .insert(accountingAccounts)
          .values({
            companyId: principal.companyId,
            code: acc.code,
            name: acc.name,
            kind: acc.kind,
            normalBalance: acc.normalBalance,
            satGroupCode: acc.satGroupCode,
            cashFlowRole: acc.cashFlowRole,
            parentId,
            postable: acc.postable,
            active: true,
            validFrom: plan.validFrom,
            createdBy: principal.actorId,
            updatedBy: principal.actorId,
          })
          .onConflictDoNothing({
            target: [accountingAccounts.companyId, accountingAccounts.code],
          })
          .returning({ id: accountingAccounts.id, code: accountingAccounts.code });

        if (inserted) {
          accountIdByCode.set(inserted.code, inserted.id);
          accountsCreated += 1;
        }
      }

      let rulesCreated = 0;
      for (const rule of plan.rules) {
        if (rule.status !== "CREATE") continue;
        const mappedEntries = rule.entries
          .map(e => ({
            role: e.role,
            accountId: accountIdByCode.get(e.accountCode),
            required: e.required,
          }))
          .filter((e): e is { role: string; accountId: string; required: boolean } => Boolean(e.accountId));

        if (mappedEntries.length === 0) continue;

        const [createdRule] = await tx
          .insert(accountingRules)
          .values({
            companyId: principal.companyId,
            code: rule.code,
            name: rule.name,
            eventType: rule.eventType,
            version: 1,
            effectiveFrom: plan.effectiveFrom,
            supersedesId: null,
            active: true,
            notes: rule.notes,
            createdBy: principal.actorId,
            updatedBy: principal.actorId,
          })
          .onConflictDoNothing()
          .returning({ id: accountingRules.id });

        if (!createdRule) continue;

        await tx.insert(accountingRuleEntries).values(
          mappedEntries.map(entry => ({
            companyId: principal.companyId,
            ruleId: createdRule.id,
            role: entry.role,
            accountId: entry.accountId,
            costCenterId: null,
            required: entry.required,
          })),
        );
        rulesCreated += 1;
      }

      return {
        ...plan,
        dryRun: false,
        applied: { accountsCreated, rulesCreated },
      };
    });
  } catch (error) {
    if (isApiError(error)) throw error;
    if (error instanceof ZodError) {
      throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa los parámetros de la plantilla contable.");
    }
    throw ApiError.internal("No se pudo aplicar la plantilla contable.");
  }
}
