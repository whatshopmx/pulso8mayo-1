import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { ApiError } from "@/lib/api/error";
import { db } from "@/lib/db";
import { branches, companies, companyBankAccounts, legalEntities } from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { logDataAccess } from "@/lib/security/audit";
import type { AccountingContext } from "./journal-service";

export const MEXICAN_RFC_REGEX = /^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/;
export const SAT_REGIMEN_FISCAL_REGEX = /^[0-9]{3}$/;
export const MEXICAN_POSTAL_CODE_REGEX = /^[0-9]{5}$/;

export function normalizeMexicanRfc(input: string | null | undefined): string | null {
  if (input == null) return null;
  const trimmed = input.trim().toUpperCase();
  return trimmed.length === 0 ? null : trimmed;
}

export function isValidMexicanRfc(rfc: string): boolean {
  return MEXICAN_RFC_REGEX.test(rfc.trim().toUpperCase());
}

const rfcFieldSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .refine((v) => v === "" || MEXICAN_RFC_REGEX.test(v), {
    message: "RFC inválido. Debe tener 12 caracteres (persona moral) o 13 (persona física).",
  })
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const regimenFiscalFieldSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || SAT_REGIMEN_FISCAL_REGEX.test(v), {
    message: "La clave de régimen fiscal SAT debe tener exactamente 3 dígitos (ej. 601).",
  })
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

const postalCodeFieldSchema = z
  .string()
  .trim()
  .refine((v) => v === "" || MEXICAN_POSTAL_CODE_REGEX.test(v), {
    message: "El código postal fiscal debe tener exactamente 5 dígitos.",
  })
  .transform((v) => (v === "" ? null : v))
  .nullable()
  .optional();

export const createLegalEntitySchema = z
  .object({
    rfc: rfcFieldSchema,
    razonSocial: z.string().trim().min(1, "La razón social es obligatoria.").max(200),
    regimenFiscal: regimenFiscalFieldSchema,
    postalCode: postalCodeFieldSchema,
    isDefault: z.boolean().optional(),
    branchIds: z.array(z.uuid()).optional(),
    bankAccountIds: z.array(z.uuid()).optional(),
  })
  .strict();

export const updateLegalEntitySchema = z
  .object({
    rfc: rfcFieldSchema,
    razonSocial: z.string().trim().min(1).max(200).optional(),
    regimenFiscal: regimenFiscalFieldSchema,
    postalCode: postalCodeFieldSchema,
    isDefault: z.boolean().optional(),
    active: z.boolean().optional(),
    branchIds: z.array(z.uuid()).optional(),
    bankAccountIds: z.array(z.uuid()).optional(),
  })
  .strict();

export type CreateLegalEntityInput = z.infer<typeof createLegalEntitySchema>;
export type UpdateLegalEntityInput = z.infer<typeof updateLegalEntitySchema>;

export interface LegalEntityRecord {
  id: string;
  companyId: string;
  rfc: string | null;
  razonSocial: string;
  regimenFiscal: string | null;
  postalCode: string | null;
  isDefault: boolean;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface LegalEntityAssignmentView {
  items: LegalEntityRecord[];
  branches: Array<{ id: string; name: string; code: string | null; branchType: string; legalEntityId: string | null }>;
  bankAccounts: Array<{ id: string; label: string; bankName: string; accountLastFour: string; legalEntityId: string | null }>;
}

type DbLike = Pick<typeof db, "select" | "insert" | "update" | "execute">;

/**
 * Pure validation helper for multi-RFC rules (used by service and unit tests).
 */
export function assertMultiRfcInvariant(params: {
  existingActiveCount: number;
  rfc: string | null;
  isCreating: boolean;
}): void {
  const { existingActiveCount, rfc, isCreating } = params;
  if (isCreating && existingActiveCount >= 1 && !rfc) {
    throw ApiError.badRequest(
      "El RFC es obligatorio al dar de alta una segunda razón social en el grupo.",
    );
  }
  if (!isCreating && existingActiveCount > 1 && !rfc) {
    throw ApiError.badRequest(
      "No puedes dejar sin RFC una razón social cuando el grupo opera con múltiples razones sociales.",
    );
  }
  if (rfc && !isValidMexicanRfc(rfc)) {
    throw ApiError.badRequest(
      "RFC inválido. Debe tener 12 caracteres (persona moral) o 13 (persona física).",
    );
  }
}

/**
 * Ensures the company has a default legal entity row and returns it.
 * Safe in test/fresh-tenant environments without requiring prior backfill.
 */
export async function ensureDefaultLegalEntityIn(
  tx: DbLike,
  companyId: string,
): Promise<LegalEntityRecord> {
  const [existingDefault] = await tx
    .select()
    .from(legalEntities)
    .where(and(eq(legalEntities.companyId, companyId), eq(legalEntities.isDefault, true)))
    .limit(1);

  if (existingDefault) return existingDefault;

  const [anyEntity] = await tx
    .select()
    .from(legalEntities)
    .where(and(eq(legalEntities.companyId, companyId), eq(legalEntities.active, true)))
    .orderBy(asc(legalEntities.createdAt))
    .limit(1);

  if (anyEntity) {
    const [promoted] = await tx
      .update(legalEntities)
      .set({ isDefault: true, updatedAt: new Date() })
      .where(and(eq(legalEntities.companyId, companyId), eq(legalEntities.id, anyEntity.id)))
      .returning();
    return promoted ?? { ...anyEntity, isDefault: true };
  }

  const [company] = await tx
    .select({ name: companies.name, taxId: companies.taxId })
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1);

  const rawRfc = normalizeMexicanRfc(company?.taxId);
  const validRfc = rawRfc && isValidMexicanRfc(rawRfc) ? rawRfc : null;
  const razonSocial = (company?.name?.trim() || "Razón social principal").slice(0, 200);

  const [created] = await tx
    .insert(legalEntities)
    .values({
      companyId,
      rfc: validRfc,
      razonSocial,
      isDefault: true,
      active: true,
    })
    .returning();

  return created;
}

export async function resolveDefaultLegalEntityIn(
  tx: DbLike,
  companyId: string,
): Promise<LegalEntityRecord> {
  return ensureDefaultLegalEntityIn(tx, companyId);
}

/**
 * Resolves the legal entity owning a branch (falling back to company default if unassigned or corporate).
 */
export async function resolveLegalEntityForBranchIn(
  tx: DbLike,
  companyId: string,
  branchId: string | null | undefined,
): Promise<string> {
  if (branchId) {
    const [branch] = await tx
      .select({ id: branches.id, legalEntityId: branches.legalEntityId })
      .from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
      .limit(1);

    if (branch?.legalEntityId) {
      return branch.legalEntityId;
    }
  }
  const fallback = await ensureDefaultLegalEntityIn(tx, companyId);
  return fallback.id;
}

/**
 * Resolves the legal entity owning a company bank account (falling back to company default if unassigned).
 */
export async function resolveLegalEntityForBankAccountIn(
  tx: DbLike,
  companyId: string,
  bankAccountId: string | null | undefined,
): Promise<string | null> {
  if (!bankAccountId) return null;
  const [bank] = await tx
    .select({ id: companyBankAccounts.id, legalEntityId: companyBankAccounts.legalEntityId })
    .from(companyBankAccounts)
    .where(and(eq(companyBankAccounts.companyId, companyId), eq(companyBankAccounts.id, bankAccountId)))
    .limit(1);

  if (!bank) return null;
  if (bank.legalEntityId) return bank.legalEntityId;
  const fallback = await ensureDefaultLegalEntityIn(tx, companyId);
  return fallback.id;
}

/**
 * Validates and resolves the legalEntityId for a journal/opening/close given optional branchId & requestedLegalEntityId.
 * Rejects HTTP 409 if branchId belongs to a different legal entity than requestedLegalEntityId, or if entity is cross-tenant.
 */
export async function validateBranchAndLegalEntityIn(
  tx: DbLike,
  companyId: string,
  branchId: string | null | undefined,
  requestedLegalEntityId: string | null | undefined,
): Promise<string> {
  if (requestedLegalEntityId) {
    const [entity] = await tx
      .select({ id: legalEntities.id, active: legalEntities.active })
      .from(legalEntities)
      .where(and(eq(legalEntities.companyId, companyId), eq(legalEntities.id, requestedLegalEntityId)))
      .limit(1);
    if (!entity) {
      throw new ApiError("La razón social indicada no existe en esta empresa.", 404);
    }
    if (!entity.active) {
      throw new ApiError("La razón social indicada está inactiva.", 409);
    }
  }

  if (branchId) {
    const branchEntityId = await resolveLegalEntityForBranchIn(tx, companyId, branchId);
    if (requestedLegalEntityId && branchEntityId !== requestedLegalEntityId) {
      throw new ApiError(
        "La sucursal seleccionada pertenece a una razón social (RFC) distinta a la indicada.",
        409,
      );
    }
    return branchEntityId;
  }

  if (requestedLegalEntityId) return requestedLegalEntityId;
  const fallback = await ensureDefaultLegalEntityIn(tx, companyId);
  return fallback.id;
}

export type AccountingViewMode = "FISCAL" | "CONSOLIDATED";

export interface ResolvedEntityScope {
  viewMode: AccountingViewMode;
  legalEntityId: string | null;
  legalEntityRfc: string | null;
  legalEntityName: string | null;
  excludeIntercompany: boolean;
  activeEntities: LegalEntityRecord[];
}

/**
 * Pure policy resolver for Fiscal (single-RFC) vs Consolidated (group, excluding intercompany) views.
 */
export function resolveEntityScopePolicy(params: {
  activeEntities: LegalEntityRecord[];
  requestedViewMode?: AccountingViewMode | null;
  requestedLegalEntityId?: string | null;
  requireSingleEntity?: boolean;
  singleEntityRequiredMessage?: string;
}): ResolvedEntityScope {
  const {
    activeEntities,
    requestedViewMode,
    requestedLegalEntityId,
    requireSingleEntity = false,
    singleEntityRequiredMessage = "Selecciona una razón social (RFC) para esta vista fiscal.",
  } = params;

  const viewMode: AccountingViewMode = requireSingleEntity
    ? "FISCAL"
    : requestedViewMode ?? (requestedLegalEntityId ? "FISCAL" : "CONSOLIDATED");

  if (requestedLegalEntityId) {
    const match = activeEntities.find((e) => e.id === requestedLegalEntityId);
    if (!match) {
      throw new ApiError("La razón social indicada no existe o está inactiva en esta empresa.", 404);
    }
    return {
      viewMode: "FISCAL",
      legalEntityId: match.id,
      legalEntityRfc: match.rfc,
      legalEntityName: match.razonSocial,
      excludeIntercompany: false,
      activeEntities,
    };
  }

  if (viewMode === "FISCAL") {
    if (activeEntities.length > 1) {
      throw ApiError.badRequest(singleEntityRequiredMessage);
    }
    const single = activeEntities[0] ?? null;
    return {
      viewMode: "FISCAL",
      legalEntityId: single?.id ?? null,
      legalEntityRfc: single?.rfc ?? null,
      legalEntityName: single?.razonSocial ?? null,
      excludeIntercompany: false,
      activeEntities,
    };
  }

  // CONSOLIDATED: sum all RFCs of companyId and exclude is_intercompany_elimination = true
  return {
    viewMode: "CONSOLIDATED",
    legalEntityId: null,
    legalEntityRfc: null,
    legalEntityName: null,
    excludeIntercompany: true,
    activeEntities,
  };
}

export async function listActiveLegalEntitiesIn(
  tx: Pick<typeof db, "select">,
  companyId: string,
): Promise<LegalEntityRecord[]> {
  return tx
    .select()
    .from(legalEntities)
    .where(and(eq(legalEntities.companyId, companyId), eq(legalEntities.active, true)))
    .orderBy(sql`${legalEntities.isDefault} DESC`, asc(legalEntities.razonSocial));
}

async function applyAssignmentsIn(
  tx: DbLike,
  companyId: string,
  legalEntityId: string,
  branchIds?: string[],
  bankAccountIds?: string[],
) {
  if (branchIds && branchIds.length > 0) {
    const found = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, companyId), inArray(branches.id, branchIds)));
    if (found.length !== new Set(branchIds).size) {
      throw new ApiError("Una o más sucursales no pertenecen a esta empresa.", 409);
    }
    await tx
      .update(branches)
      .set({ legalEntityId })
      .where(and(eq(branches.companyId, companyId), inArray(branches.id, branchIds)));
  }

  if (bankAccountIds && bankAccountIds.length > 0) {
    const found = await tx
      .select({ id: companyBankAccounts.id })
      .from(companyBankAccounts)
      .where(and(eq(companyBankAccounts.companyId, companyId), inArray(companyBankAccounts.id, bankAccountIds)));
    if (found.length !== new Set(bankAccountIds).size) {
      throw new ApiError("Una o más cuentas bancarias no pertenecen a esta empresa.", 409);
    }
    await tx
      .update(companyBankAccounts)
      .set({ legalEntityId, updatedAt: new Date() })
      .where(and(eq(companyBankAccounts.companyId, companyId), inArray(companyBankAccounts.id, bankAccountIds)));
  }
}

export async function listLegalEntities(ctx: AccountingContext): Promise<LegalEntityAssignmentView> {
  return withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async (tx) => {
    await ensureDefaultLegalEntityIn(tx, ctx.companyId);

    const items = await tx
      .select()
      .from(legalEntities)
      .where(eq(legalEntities.companyId, ctx.companyId))
      .orderBy(sql`${legalEntities.isDefault} DESC`, asc(legalEntities.razonSocial));

    const branchRows = await tx
      .select({
        id: branches.id,
        name: branches.name,
        code: branches.code,
        branchType: branches.branchType,
        legalEntityId: branches.legalEntityId,
      })
      .from(branches)
      .where(and(eq(branches.companyId, ctx.companyId), eq(branches.active, true)))
      .orderBy(asc(branches.name));

    const bankRows = await tx
      .select({
        id: companyBankAccounts.id,
        label: companyBankAccounts.label,
        bankName: companyBankAccounts.bankName,
        accountLastFour: companyBankAccounts.accountLastFour,
        legalEntityId: companyBankAccounts.legalEntityId,
      })
      .from(companyBankAccounts)
      .where(and(eq(companyBankAccounts.companyId, ctx.companyId), eq(companyBankAccounts.active, true)))
      .orderBy(asc(companyBankAccounts.label));

    return { items, branches: branchRows, bankAccounts: bankRows };
  });
}

export async function createLegalEntity(
  ctx: AccountingContext,
  input: CreateLegalEntityInput,
): Promise<LegalEntityRecord> {
  const parsed = createLegalEntitySchema.parse(input);
  return withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.companyId}, 505))`);
    await ensureDefaultLegalEntityIn(tx, ctx.companyId);

    const existingActive = await listActiveLegalEntitiesIn(tx, ctx.companyId);
    const normalizedRfc = normalizeMexicanRfc(parsed.rfc);

    assertMultiRfcInvariant({
      existingActiveCount: existingActive.length,
      rfc: normalizedRfc,
      isCreating: true,
    });

    if (normalizedRfc) {
      const [dup] = await tx
        .select({ id: legalEntities.id })
        .from(legalEntities)
        .where(and(eq(legalEntities.companyId, ctx.companyId), eq(legalEntities.rfc, normalizedRfc)))
        .limit(1);
      if (dup) {
        throw new ApiError(`Ya existe una razón social registrada con el RFC ${normalizedRfc}.`, 409);
      }
    }

    const willBeDefault = Boolean(parsed.isDefault);
    if (willBeDefault) {
      await tx
        .update(legalEntities)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(and(eq(legalEntities.companyId, ctx.companyId), eq(legalEntities.isDefault, true)));
    }

    const [created] = await tx
      .insert(legalEntities)
      .values({
        companyId: ctx.companyId,
        rfc: normalizedRfc,
        razonSocial: parsed.razonSocial,
        regimenFiscal: parsed.regimenFiscal ?? null,
        postalCode: parsed.postalCode ?? null,
        isDefault: willBeDefault,
        active: true,
      })
      .returning();

    await applyAssignmentsIn(tx, ctx.companyId, created.id, parsed.branchIds, parsed.bankAccountIds);

    await logDataAccess({
      userId: ctx.actorId,
      companyId: ctx.companyId,
      action: "UPDATE",
      resource: "legal_entities",
      resourceId: created.id,
      decision: {
        allowed: true,
        reason: `Alta de razón social ${created.razonSocial}${created.rfc ? ` (${created.rfc})` : ""}`,
      },
    });

    return created;
  });
}

export async function updateLegalEntity(
  ctx: AccountingContext,
  id: string,
  input: UpdateLegalEntityInput,
): Promise<LegalEntityRecord> {
  const parsed = updateLegalEntitySchema.parse(input);
  return withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.companyId}, 505))`);

    const [current] = await tx
      .select()
      .from(legalEntities)
      .where(and(eq(legalEntities.companyId, ctx.companyId), eq(legalEntities.id, id)))
      .limit(1);

    if (!current) {
      throw new ApiError("La razón social indicada no existe en esta empresa.", 404);
    }

    const existingActive = await listActiveLegalEntitiesIn(tx, ctx.companyId);

    const nextActive = parsed.active ?? current.active;
    const nextIsDefault = parsed.isDefault ?? current.isDefault;

    if (current.isDefault && !nextIsDefault) {
      throw new ApiError(
        "No puedes quitar la marca principal directamente; promueve otra razón social activa como principal.",
        409,
      );
    }
    if (nextIsDefault && !nextActive) {
      throw new ApiError("La razón social principal debe permanecer activa.", 409);
    }
    if (current.isDefault && !nextActive) {
      throw new ApiError(
        "No puedes desactivar la razón social principal. Designa otra razón social principal primero.",
        409,
      );
    }

    const nextRfc = parsed.rfc !== undefined ? normalizeMexicanRfc(parsed.rfc) : current.rfc;
    if (nextActive) {
      assertMultiRfcInvariant({
        existingActiveCount: existingActive.length,
        rfc: nextRfc,
        isCreating: false,
      });
    }

    if (nextRfc && nextRfc !== current.rfc) {
      const [dup] = await tx
        .select({ id: legalEntities.id })
        .from(legalEntities)
        .where(
          and(
            eq(legalEntities.companyId, ctx.companyId),
            eq(legalEntities.rfc, nextRfc),
            ne(legalEntities.id, id),
          ),
        )
        .limit(1);
      if (dup) {
        throw new ApiError(`Ya existe otra razón social registrada con el RFC ${nextRfc}.`, 409);
      }
    }

    if (nextIsDefault && !current.isDefault) {
      await tx
        .update(legalEntities)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(
          and(
            eq(legalEntities.companyId, ctx.companyId),
            eq(legalEntities.isDefault, true),
            ne(legalEntities.id, id),
          ),
        );
    }

    const [updated] = await tx
      .update(legalEntities)
      .set({
        rfc: nextRfc,
        razonSocial: parsed.razonSocial ?? current.razonSocial,
        regimenFiscal: parsed.regimenFiscal !== undefined ? parsed.regimenFiscal : current.regimenFiscal,
        postalCode: parsed.postalCode !== undefined ? parsed.postalCode : current.postalCode,
        isDefault: nextIsDefault,
        active: nextActive,
        updatedAt: new Date(),
      })
      .where(and(eq(legalEntities.companyId, ctx.companyId), eq(legalEntities.id, id)))
      .returning();

    await applyAssignmentsIn(tx, ctx.companyId, updated.id, parsed.branchIds, parsed.bankAccountIds);

    await logDataAccess({
      userId: ctx.actorId,
      companyId: ctx.companyId,
      action: "UPDATE",
      resource: "legal_entities",
      resourceId: updated.id,
      decision: {
        allowed: true,
        reason: `Actualización de razón social ${updated.razonSocial}${updated.rfc ? ` (${updated.rfc})` : ""}`,
      },
    });

    return updated;
  });
}
