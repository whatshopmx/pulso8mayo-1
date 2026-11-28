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
import { ApiError } from "@/lib/api/error";
import { AuditService } from "./audit-service";

export interface BranchParConfigDto {
  id: string;
  companyId: string;
  branchId: string;
  itemId: string;
  minLevel: number;
  maxLevel: number | null;
  parLevel: number | null;
  leadTimeDays: number | null;
  updatedBy: string;
  updatedAt: Date;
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
    leadTimeDays: row.leadTimeDays ?? null,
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
  leadTimeDays?: number | null;
  actorId: string;
  reason?: string | null;
}): Promise<BranchParConfigDto> {
  if (!Number.isFinite(params.minLevel) || params.minLevel < 0) {
    throw ApiError.badRequest("minLevel debe ser un número mayor o igual a 0.");
  }
  const maxLevel = params.maxLevel ?? null;
  const parLevel = params.parLevel ?? null;
  const leadTimeDays = params.leadTimeDays ?? null;

  if (maxLevel !== null && (!Number.isFinite(maxLevel) || maxLevel < params.minLevel)) {
    throw ApiError.badRequest("maxLevel debe ser mayor o igual a minLevel.");
  }
  if (parLevel !== null && (!Number.isFinite(parLevel) || parLevel < params.minLevel)) {
    throw ApiError.badRequest("parLevel debe ser mayor o igual a minLevel.");
  }
  if (leadTimeDays !== null && (!Number.isInteger(leadTimeDays) || leadTimeDays < 0)) {
    throw ApiError.badRequest("leadTimeDays debe ser un entero mayor o igual a 0.");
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

    const now = new Date();
    const values = {
      minLevel: String(params.minLevel),
      maxLevel: maxLevel !== null ? String(maxLevel) : null,
      parLevel: parLevel !== null ? String(parLevel) : null,
      leadTimeDays,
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
              leadTimeDays: existing.leadTimeDays ?? null,
            }
          : null,
        newValue: {
          itemId: params.itemId,
          minLevel: params.minLevel,
          maxLevel,
          parLevel,
          leadTimeDays,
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
