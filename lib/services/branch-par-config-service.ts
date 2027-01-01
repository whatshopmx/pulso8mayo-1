/**
 * INV-05 — Servicio de parámetros PAR / min-max por sucursal e insumo.
 *
 * - Valida coherencia numérica (`minLevel >= 0`, `maxLevel >= minLevel`,
 *   `parLevel >= minLevel`, `leadTimeDays >= 0`).
 * - Verifica pertenencia de `branchId` e `itemId` a `companyId` (`404` si no
 *   pertenecen al tenant, sin filtrar existencia).
 * - Registra auditoría `AUD-02` dentro de la misma transacción.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branchInventoryParConfigs,
  branches,
  inventoryItems,
} from "@/lib/db/schema";
import type { ParByDayOfWeek, ParDayKey } from "@/lib/db/schema/branch-inventory-par";
import { ApiError } from "@/lib/api/error";
import { AuditService } from "./audit-service";

export type { ParByDayOfWeek, ParDayKey };

const DAY_INDEX_TO_KEY: readonly ParDayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export interface BranchParConfigDto {
  id: string;
  companyId: string;
  branchId: string;
  itemId: string;
  minLevel: number;
  maxLevel: number | null;
  parLevel: number | null;
  parByDay: ParByDayOfWeek | null;
  leadTimeDays: number | null;
  safetyStockQty: number | null;
  targetCoverDays: number | null;
  updatedBy: string;
  updatedAt: Date;
}

/**
 * Resuelve el Par Level efectivo para un día de la semana (0=dom..6=sáb o clave
 * `mon`..`sun`). Si el día no tiene override, cae a `parLevel` → `maxLevel` → `minLevel`.
 */
export function resolveEffectiveParLevel(
  config: Pick<BranchParConfigDto, "minLevel" | "maxLevel" | "parLevel" | "parByDay">,
  dayOfWeek: number | ParDayKey,
): number {
  const key: ParDayKey = typeof dayOfWeek === "number" ? DAY_INDEX_TO_KEY[((dayOfWeek % 7) + 7) % 7] : dayOfWeek;
  const dayPar = config.parByDay?.[key];
  if (typeof dayPar === "number" && Number.isFinite(dayPar) && dayPar >= 0) {
    return dayPar;
  }
  if (config.parLevel !== null && Number.isFinite(config.parLevel)) return config.parLevel;
  if (config.maxLevel !== null && Number.isFinite(config.maxLevel)) return config.maxLevel;
  return config.minLevel;
}

/**
 * Calcula la cantidad sugerida a pedir: `max(0, parEfectivo(díaObjetivo) - existenciaActual)`.
 */
export function computeSuggestedOrderQty(
  config: Pick<BranchParConfigDto, "minLevel" | "maxLevel" | "parLevel" | "parByDay">,
  currentStock: number,
  targetDayOfWeek: number | ParDayKey,
): number {
  const targetPar = resolveEffectiveParLevel(config, targetDayOfWeek);
  const diff = targetPar - currentStock;
  return diff > 0 ? Math.round(diff * 10000) / 10000 : 0;
}

function normalizeParByDay(
  parByDay: ParByDayOfWeek | null | undefined,
  minLevel: number,
): ParByDayOfWeek | null {
  if (!parByDay) return null;
  const cleaned: ParByDayOfWeek = {};
  let count = 0;
  for (const key of DAY_INDEX_TO_KEY) {
    const val = parByDay[key];
    if (val === undefined) continue;
    if (!Number.isFinite(val) || val < minLevel) {
      throw ApiError.badRequest(`parByDay.${key} debe ser un número mayor o igual a minLevel.`);
    }
    cleaned[key] = val;
    count++;
  }
  return count > 0 ? cleaned : null;
}

function toDto(row: typeof branchInventoryParConfigs.$inferSelect): BranchParConfigDto {
  return {
    id: row.id,
    companyId: row.companyId,
    branchId: row.branchId,
    itemId: row.itemId,
    minLevel: Number(row.minLevel),
    maxLevel: row.maxLevel !== null ? Number(row.maxLevel) : null,
    parLevel: row.parLevel !== null ? Number(row.parLevel) : null,
    parByDay: (row.parByDay as ParByDayOfWeek | null) ?? null,
    leadTimeDays: row.leadTimeDays ?? null,
    safetyStockQty: row.safetyStockQty !== null ? Number(row.safetyStockQty) : null,
    targetCoverDays: row.targetCoverDays ?? null,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

export async function upsertBranchParConfig(params: {
  companyId: string;
  branchId: string;
  itemId: string;
  minLevel: number;
  maxLevel?: number | null;
  parLevel?: number | null;
  parByDay?: ParByDayOfWeek | null;
  leadTimeDays?: number | null;
  safetyStockQty?: number | null;
  targetCoverDays?: number | null;
  /** INV-CTL-05: conserva los campos omitidos del registro existente (recálculo). */
  preserveOmitted?: boolean;
  actorId: string;
  reason?: string | null;
}): Promise<BranchParConfigDto> {
  if (!Number.isFinite(params.minLevel) || params.minLevel < 0) {
    throw ApiError.badRequest("minLevel debe ser un número mayor o igual a 0.");
  }

  return db.transaction(async (tx) => {
    const [[branch], [item]] = await Promise.all([
      tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
        .limit(1),
      tx
        .select({ id: inventoryItems.id, name: inventoryItems.name })
        .from(inventoryItems)
        .where(and(eq(inventoryItems.id, params.itemId), eq(inventoryItems.companyId, params.companyId)))
        .limit(1),
    ]);

    if (!branch) throw ApiError.notFound("Sucursal no encontrada para la empresa.");
    if (!item) throw ApiError.notFound("Insumo no encontrado para la empresa.");

    const [existing] = await tx
      .select()
      .from(branchInventoryParConfigs)
      .where(
        and(
          eq(branchInventoryParConfigs.companyId, params.companyId),
          eq(branchInventoryParConfigs.branchId, params.branchId),
          eq(branchInventoryParConfigs.itemId, params.itemId),
        ),
      )
      .for("update");

    const keep = params.preserveOmitted === true && existing !== undefined;
    const maxLevel =
      params.maxLevel !== undefined
        ? params.maxLevel
        : keep
          ? existing.maxLevel !== null
            ? Number(existing.maxLevel)
            : null
          : null;
    const parLevel =
      params.parLevel !== undefined
        ? params.parLevel
        : keep
          ? existing.parLevel !== null
            ? Number(existing.parLevel)
            : null
          : null;
    const parByDay = normalizeParByDay(
      params.parByDay !== undefined
        ? params.parByDay
        : keep
          ? ((existing.parByDay as ParByDayOfWeek | null) ?? null)
          : null,
      params.minLevel,
    );
    const leadTimeDays =
      params.leadTimeDays !== undefined
        ? params.leadTimeDays
        : keep
          ? existing.leadTimeDays ?? null
          : null;
    const safetyStockQty =
      params.safetyStockQty !== undefined
        ? params.safetyStockQty
        : keep && existing.safetyStockQty !== null
          ? Number(existing.safetyStockQty)
          : null;
    const targetCoverDays =
      params.targetCoverDays !== undefined
        ? params.targetCoverDays
        : keep
          ? existing.targetCoverDays ?? null
          : null;

    if (maxLevel !== null && (!Number.isFinite(maxLevel) || maxLevel < params.minLevel)) {
      throw ApiError.badRequest("maxLevel debe ser mayor o igual a minLevel.");
    }
    if (parLevel !== null && (!Number.isFinite(parLevel) || parLevel < params.minLevel)) {
      throw ApiError.badRequest("parLevel debe ser mayor o igual a minLevel.");
    }
    if (leadTimeDays !== null && (!Number.isInteger(leadTimeDays) || leadTimeDays < 0)) {
      throw ApiError.badRequest("leadTimeDays debe ser un entero mayor o igual a 0.");
    }
    if (safetyStockQty !== null && (!Number.isFinite(safetyStockQty) || safetyStockQty < 0)) {
      throw ApiError.badRequest("safetyStockQty debe ser un número mayor o igual a 0.");
    }
    if (
      targetCoverDays !== null &&
      (!Number.isInteger(targetCoverDays) || targetCoverDays < 1 || targetCoverDays > 365)
    ) {
      throw ApiError.badRequest("targetCoverDays debe ser un entero entre 1 y 365.");
    }

    const now = new Date();
    const values = {
      minLevel: String(params.minLevel),
      maxLevel: maxLevel !== null ? String(maxLevel) : null,
      parLevel: parLevel !== null ? String(parLevel) : null,
      parByDay,
      leadTimeDays,
      safetyStockQty: safetyStockQty !== null ? String(safetyStockQty) : null,
      targetCoverDays,
      updatedBy: params.actorId,
      updatedAt: now,
    };

    const [saved] = existing
      ? await tx
          .update(branchInventoryParConfigs)
          .set(values)
          .where(eq(branchInventoryParConfigs.id, existing.id))
          .returning()
      : await tx
          .insert(branchInventoryParConfigs)
          .values({
            companyId: params.companyId,
            branchId: params.branchId,
            itemId: params.itemId,
            ...values,
          })
          .returning();

    const auditReason =
      params.reason && params.reason.trim().length >= 4
        ? params.reason.trim()
        : `Actualización PAR/min-max sucursal para ${item.name}`;

    await AuditService.logCriticalInventoryAction(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        action: existing ? "UPDATE" : "CREATE",
        entityType: "ITEM",
        entityId: saved.id,
        oldValue: existing
          ? {
              minLevel: Number(existing.minLevel),
              maxLevel: existing.maxLevel !== null ? Number(existing.maxLevel) : null,
              parLevel: existing.parLevel !== null ? Number(existing.parLevel) : null,
              parByDay: existing.parByDay ?? null,
              leadTimeDays: existing.leadTimeDays ?? null,
              safetyStockQty:
                existing.safetyStockQty !== null ? Number(existing.safetyStockQty) : null,
              targetCoverDays: existing.targetCoverDays ?? null,
            }
          : null,
        newValue: {
          itemId: params.itemId,
          minLevel: params.minLevel,
          maxLevel,
          parLevel,
          parByDay,
          leadTimeDays,
          safetyStockQty,
          targetCoverDays,
        },
        performedBy: params.actorId,
        reason: auditReason,
        metadata: {
          source: "INV-05_BRANCH_PAR_CONFIG",
          itemId: params.itemId,
          branchId: params.branchId,
        },
      },
      tx,
    );

    return toDto(saved);
  });
}

export async function listBranchParConfigs(params: {
  companyId: string;
  branchId: string;
}): Promise<BranchParConfigDto[]> {
  const [branch] = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
    .limit(1);

  if (!branch) {
    throw ApiError.notFound("Sucursal no encontrada para la empresa.");
  }

  const rows = await db
    .select()
    .from(branchInventoryParConfigs)
    .where(
      and(
        eq(branchInventoryParConfigs.companyId, params.companyId),
        eq(branchInventoryParConfigs.branchId, params.branchId),
      ),
    );

  return rows.map(toDto);
}
