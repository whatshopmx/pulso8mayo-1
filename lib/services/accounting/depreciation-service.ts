import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import { ApiError, isApiError } from "@/lib/api/error";
import {
  accountingAccounts,
  accountingDepreciationRuns,
  accountingFixedAssets,
  accountingJournals,
  branches,
  financialPeriods,
  users,
} from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { getRoleScope } from "@/lib/rbac/resource-scope";
import { MAX_CENTS } from "./amounts";
import { monthBounds } from "./close-service";
import { insertJournalLines, postInTransaction } from "./journal-service";
import { resolveLegalEntityForBranchIn } from "./legal-entity-service";

export const FIXED_ASSET_CATEGORIES = [
  "KITCHEN_EQUIPMENT",
  "FURNITURE",
  "LEASEHOLD_IMPROVEMENTS",
  "POS_IT",
] as const;
export type FixedAssetCategory = typeof FIXED_ASSET_CATEGORIES[number];

export interface DepreciationContext {
  companyId: string;
  actorId: string;
  role: Role;
}

const day = z.iso.date().refine(v => v >= "0001-01-01", "Fecha inválida.");

export const createFixedAssetSchema = z
  .object({
    branchId: z.uuid(),
    name: z.string().trim().min(2).max(160),
    category: z.enum(FIXED_ASSET_CATEGORIES),
    acquisitionDate: day,
    acquisitionCostCents: z.number().int().min(1).max(MAX_CENTS),
    usefulLifeMonths: z.number().int().min(1).max(600),
    monthlyDepreciationCents: z.number().int().min(1).max(MAX_CENTS).optional(),
    assetAccountId: z.uuid(),
    accumulatedDepAccountId: z.uuid(),
    expenseAccountId: z.uuid(),
  })
  .strict();

export const generateDepreciationSchema = z
  .object({
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    mode: z.enum(["DRAFT", "POSTED"]).default("DRAFT"),
  })
  .strict();

/**
 * Pure deterministic monthly depreciation calculator.
 * Never depreciates inactive assets, assets acquired after the period end,
 * or past `acquisitionCostCents` (caps final month to residual cents).
 */
export function computeMonthlyDepreciationAmountCents(
  asset: {
    active: boolean;
    acquisitionDate: string;
    acquisitionCostCents: number;
    monthlyDepreciationCents: number;
  },
  accumulatedPriorCents: number,
  year: number,
  month: number,
): number {
  if (!asset.active) return 0;
  const { periodEnd } = monthBounds(year, month);
  if (asset.acquisitionDate > periodEnd) return 0;
  const remaining = asset.acquisitionCostCents - Math.max(0, accumulatedPriorCents);
  if (remaining <= 0) return 0;
  return Math.min(asset.monthlyDepreciationCents, remaining);
}

export function defaultMonthlyDepreciationCents(
  acquisitionCostCents: number,
  usefulLifeMonths: number,
): number {
  return Math.max(1, Math.round(acquisitionCostCents / usefulLifeMonths));
}

export async function createFixedAsset(
  ctx: DepreciationContext,
  rawInput: z.input<typeof createFixedAssetSchema>,
) {
  try {
    if (!hasPermission(ctx.role, "accounting", "create") || getRoleScope(ctx.role) !== "COMPANY") {
      throw ApiError.forbidden("No tienes permiso para registrar activos fijos contables.");
    }
    const input = createFixedAssetSchema.parse(rawInput);
    const monthlyDep =
      input.monthlyDepreciationCents ??
      defaultMonthlyDepreciationCents(input.acquisitionCostCents, input.usefulLifeMonths);
    if (monthlyDep > input.acquisitionCostCents) {
      throw ApiError.badRequest("La depreciación mensual no puede exceder el costo de adquisición.");
    }

    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.companyId, ctx.companyId), eq(branches.id, input.branchId), eq(branches.active, true)))
        .limit(1);
      if (!branch) throw ApiError.notFound("La sucursal indicada no existe o está inactiva.");

      const accountIds = [input.assetAccountId, input.accumulatedDepAccountId, input.expenseAccountId];
      const accounts = await tx
        .select({
          id: accountingAccounts.id,
          kind: accountingAccounts.kind,
          active: accountingAccounts.active,
          postable: accountingAccounts.postable,
        })
        .from(accountingAccounts)
        .where(and(eq(accountingAccounts.companyId, ctx.companyId), inArray(accountingAccounts.id, accountIds)));

      const byId = new Map(accounts.map(a => [a.id, a]));
      const assetAcc = byId.get(input.assetAccountId);
      const accumAcc = byId.get(input.accumulatedDepAccountId);
      const expAcc = byId.get(input.expenseAccountId);

      if (!assetAcc || assetAcc.kind !== "ASSET" || !assetAcc.active || !assetAcc.postable) {
        throw ApiError.badRequest("La cuenta de activo debe ser de tipo ASSET, activa y de movimiento.");
      }
      if (!accumAcc || accumAcc.kind !== "ASSET" || !accumAcc.active || !accumAcc.postable) {
        throw ApiError.badRequest("La cuenta de depreciación acumulada debe ser de tipo ASSET, activa y de movimiento.");
      }
      if (!expAcc || expAcc.kind !== "EXPENSE" || !expAcc.active || !expAcc.postable) {
        throw ApiError.badRequest("La cuenta de gasto por depreciación debe ser de tipo EXPENSE, activa y de movimiento.");
      }

      const [created] = await tx
        .insert(accountingFixedAssets)
        .values({
          companyId: ctx.companyId,
          branchId: input.branchId,
          name: input.name,
          category: input.category,
          acquisitionDate: input.acquisitionDate,
          acquisitionCostCents: input.acquisitionCostCents,
          usefulLifeMonths: input.usefulLifeMonths,
          monthlyDepreciationCents: monthlyDep,
          assetAccountId: input.assetAccountId,
          accumulatedDepAccountId: input.accumulatedDepAccountId,
          expenseAccountId: input.expenseAccountId,
          active: true,
          createdBy: ctx.actorId,
          updatedBy: ctx.actorId,
        })
        .returning();
      return created;
    });
  } catch (error) {
    if (isApiError(error)) throw error;
    if (error instanceof ZodError) throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa los datos del activo fijo.");
    throw ApiError.internal("No se pudo registrar el activo fijo.");
  }
}

export async function listFixedAssets(ctx: DepreciationContext, branchId?: string | null) {
  if (!hasPermission(ctx.role, "accounting", "read")) {
    throw ApiError.forbidden("No tienes permiso para consultar activos fijos.");
  }
  return withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
    const assets = await tx
      .select({
        id: accountingFixedAssets.id,
        branchId: accountingFixedAssets.branchId,
        branchName: branches.name,
        name: accountingFixedAssets.name,
        category: accountingFixedAssets.category,
        acquisitionDate: accountingFixedAssets.acquisitionDate,
        acquisitionCostCents: accountingFixedAssets.acquisitionCostCents,
        usefulLifeMonths: accountingFixedAssets.usefulLifeMonths,
        monthlyDepreciationCents: accountingFixedAssets.monthlyDepreciationCents,
        assetAccountId: accountingFixedAssets.assetAccountId,
        accumulatedDepAccountId: accountingFixedAssets.accumulatedDepAccountId,
        expenseAccountId: accountingFixedAssets.expenseAccountId,
        active: accountingFixedAssets.active,
      })
      .from(accountingFixedAssets)
      .innerJoin(branches, eq(branches.id, accountingFixedAssets.branchId))
      .where(
        and(
          eq(accountingFixedAssets.companyId, ctx.companyId),
          branchId ? eq(accountingFixedAssets.branchId, branchId) : undefined,
        ),
      )
      .orderBy(asc(branches.name), asc(accountingFixedAssets.name));

    const accumRows = await tx.execute<{ asset_id: string; total: string }>(sql`
      SELECT asset_id, coalesce(sum(amount_cents), 0)::text AS total
      FROM accounting_depreciation_runs
      WHERE company_id = ${ctx.companyId}
      GROUP BY asset_id
    `);
    const accumByAsset = new Map(accumRows.rows.map(r => [r.asset_id, Number(r.total)]));

    return assets.map(a => {
      const accumulatedDepreciationCents = accumByAsset.get(a.id) ?? 0;
      return {
        ...a,
        accumulatedDepreciationCents,
        netBookValueCents: Math.max(0, a.acquisitionCostCents - accumulatedDepreciationCents),
      };
    });
  });
}

export async function generateMonthlyDepreciationJournals(
  ctx: DepreciationContext,
  rawInput: z.input<typeof generateDepreciationSchema>,
) {
  try {
    const input = generateDepreciationSchema.parse(rawInput);
    const requiredAction = input.mode === "POSTED" ? "publish" : "create";
    if (!hasPermission(ctx.role, "accounting", requiredAction) || getRoleScope(ctx.role) !== "COMPANY") {
      throw ApiError.forbidden("No tienes permiso para generar pólizas de depreciación.");
    }

    const { periodEnd, monthStr } = monthBounds(input.year, input.month);

    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ctx.companyId}, 620))`);

      const [closed] = await tx
        .select({ id: financialPeriods.id })
        .from(financialPeriods)
        .where(
          and(
            eq(financialPeriods.companyId, ctx.companyId),
            eq(financialPeriods.year, input.year),
            eq(financialPeriods.month, input.month),
            eq(financialPeriods.status, "CLOSED"),
          ),
        )
        .limit(1);
      if (closed) {
        throw ApiError.conflict(`El periodo ${input.year}-${monthStr} está cerrado; no se pueden generar depreciaciones.`);
      }

      const assets = await tx
        .select()
        .from(accountingFixedAssets)
        .where(and(eq(accountingFixedAssets.companyId, ctx.companyId), eq(accountingFixedAssets.active, true)))
        .orderBy(asc(accountingFixedAssets.branchId), asc(accountingFixedAssets.name));

      const existingPeriodRuns = await tx
        .select({ assetId: accountingDepreciationRuns.assetId })
        .from(accountingDepreciationRuns)
        .where(
          and(
            eq(accountingDepreciationRuns.companyId, ctx.companyId),
            eq(accountingDepreciationRuns.year, input.year),
            eq(accountingDepreciationRuns.month, input.month),
          ),
        );
      const alreadyDone = new Set(existingPeriodRuns.map(r => r.assetId));

      const accumRes = await tx.execute<{ asset_id: string; total: string }>(sql`
        SELECT asset_id, coalesce(sum(amount_cents), 0)::text AS total
        FROM accounting_depreciation_runs
        WHERE company_id = ${ctx.companyId}
        GROUP BY asset_id
      `);
      const accumByAsset = new Map(accumRes.rows.map(r => [r.asset_id, Number(r.total)]));

      type PlannedDep = {
        asset: typeof accountingFixedAssets.$inferSelect;
        amountCents: number;
      };
      const byBranch = new Map<string, PlannedDep[]>();
      let skippedAlreadyGenerated = 0;
      let skippedIneligible = 0;

      for (const asset of assets) {
        if (alreadyDone.has(asset.id)) {
          skippedAlreadyGenerated += 1;
          continue;
        }
        const amountCents = computeMonthlyDepreciationAmountCents(
          asset,
          accumByAsset.get(asset.id) ?? 0,
          input.year,
          input.month,
        );
        if (amountCents <= 0) {
          skippedIneligible += 1;
          continue;
        }
        const list = byBranch.get(asset.branchId) ?? [];
        list.push({ asset, amountCents });
        byBranch.set(asset.branchId, list);
      }

      const createdJournals: { journalId: string; branchId: string; status: "DRAFT" | "POSTED"; totalCents: number; assetCount: number }[] = [];

      for (const [branchId, planned] of byBranch.entries()) {
        const lines: Parameters<typeof insertJournalLines>[3] = [];
        let branchTotal = 0;
        for (const item of planned) {
          branchTotal += item.amountCents;
          const memo = `Depreciación ${input.year}-${monthStr}: ${item.asset.name}`.slice(0, 200);
          lines.push(
            {
              accountId: item.asset.expenseAccountId,
              costCenterId: null,
              debitCents: item.amountCents,
              creditCents: 0,
              memo,
            },
            {
              accountId: item.asset.accumulatedDepAccountId,
              costCenterId: null,
              debitCents: 0,
              creditCents: item.amountCents,
              memo,
            },
          );
        }

        const branchLegalEntityId = await resolveLegalEntityForBranchIn(tx, ctx.companyId, branchId);
        const [draft] = await tx
          .insert(accountingJournals)
          .values({
            companyId: ctx.companyId,
            branchId,
            legalEntityId: branchLegalEntityId,
            accountingDate: periodEnd,
            businessDate: periodEnd,
            description: `Depreciación mensual ${input.year}-${monthStr} (${planned.length} activo(s))`,
            currency: "MXN",
            sourceType: "FIXED_ASSET_DEPRECIATION",
            sourceId: `${branchId}:${input.year}-${monthStr}`,
            sourceVersion: 1,
            eventType: "DEPRECIATION_RECOGNIZED",
            createdBy: ctx.actorId,
            updatedBy: ctx.actorId,
          })
          .returning();
        if (!draft) throw ApiError.internal("No se pudo crear la póliza de depreciación.");

        await insertJournalLines(tx, ctx.companyId, draft.id, lines);

        let finalStatus: "DRAFT" | "POSTED" = "DRAFT";
        if (input.mode === "POSTED") {
          await postInTransaction(
            tx,
            ctx.companyId,
            ctx.actorId,
            draft.id,
            draft.version,
            `Depreciación mensual ${input.year}-${monthStr} confirmada.`,
          );
          finalStatus = "POSTED";
        }

        await tx.insert(accountingDepreciationRuns).values(
          planned.map(item => ({
            companyId: ctx.companyId,
            assetId: item.asset.id,
            year: input.year,
            month: input.month,
            amountCents: item.amountCents,
            journalId: draft.id,
            createdBy: ctx.actorId,
          })),
        );

        createdJournals.push({
          journalId: draft.id,
          branchId,
          status: finalStatus,
          totalCents: branchTotal,
          assetCount: planned.length,
        });
      }

      return {
        period: `${input.year}-${monthStr}`,
        mode: input.mode,
        journals: createdJournals,
        skippedAlreadyGenerated,
        skippedIneligible,
      };
    });
  } catch (error) {
    if (isApiError(error)) throw error;
    if (error instanceof ZodError) throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa el periodo de depreciación.");
    throw ApiError.internal("No se pudieron generar las pólizas de depreciación mensual.");
  }
}

/** Month-end automated worker helper: always creates DRAFT journals for review, never auto-posts. */
export async function generateMonthlyDepreciationDraftsForCompany(
  companyId: string,
  year: number,
  month: number,
) {
  const actor = await withCompanyContext({ companyId }, async tx => {
    const [owner] = await tx
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(
        and(
          eq(users.companyId, companyId),
          inArray(users.role, ["OWNER", "SUPER_ADMIN", "ADMIN"]),
          eq(users.active, true),
          isNull(users.deletedAt),
        ),
      )
      .limit(1);
    return owner ?? null;
  });
  if (!actor) return { skipped: true, reason: "NO_ACTIVE_ADMIN" };
  return generateMonthlyDepreciationJournals(
    { companyId, actorId: actor.id, role: actor.role as Role },
    { year, month, mode: "DRAFT" },
  );
}
