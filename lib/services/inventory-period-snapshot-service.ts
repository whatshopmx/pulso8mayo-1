/**
 * INV-04 — Servicio de congelación, lectura histórica y reapertura versionada
 * de costo y varianza de inventario por sucursal y período.
 *
 * Garantías:
 * 1. `freezeInventoryPeriodSnapshot`:
 *    - Exige rol >= GERENTE y ventana válida.
 *    - Bloquea el cierre si existe algún conteo físico COMPLETED con
 *      `adjustmentsStatus = 'PENDING'` en la sucursal y período (dependencia INV-03).
 *    - Bloquea duplicados activos con `409 Conflict` bajo lock transaccional.
 *    - Congela fuentes, unidades, costos unitarios y huella SHA-256 en
 *      `inventory_period_snapshots` y audita `AUD-02` en la misma transacción.
 * 2. `reopenInventoryPeriodSnapshot`:
 *    - Exige rol >= ADMIN y motivo explícito (10..500 chars).
 *    - Marca la versión `ACTIVE` como `SUPERSEDED` (nunca borra historia) y audita `AUD-02`.
 * 3. `getFrozenInventoryPeriodSnapshot` y `listInventoryPeriodSnapshotVersions`:
 *    - Leen EXCLUSIVAMENTE `inventory_period_snapshots`. Cambiar `inventory_items.last_cost`
 *      o `average_cost` posteriormente nunca altera la lectura histórica.
 */
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  accountingInventoryValuations,
  branches,
  companies,
  inventoryItems,
  inventoryMovements,
  inventoryPeriodSnapshots,
  workflowInstances,
} from "@/lib/db/schema";
import type { InventorySnapshotCostingMethod } from "@/lib/db/schema/inventory-period-snapshots";
import { ApiError } from "@/lib/api/error";
import { roleIsAtLeast } from "@/lib/permissions";
import { AuditService } from "./audit-service";
import {
  INVENTORY_SNAPSHOT_CLOSE_MIN_ROLE,
  computeInventoryPeriodSnapshot,
  validateInventorySnapshotReopen,
  validateInventorySnapshotWindow,
  type SnapshotItemCatalogInput,
  type SnapshotMovementInput,
} from "./inventory-period-snapshot-rules";

export type InventoryPeriodSnapshotRow = typeof inventoryPeriodSnapshots.$inferSelect;

function advisoryKeyForPeriod(companyId: string, branchId: string, periodStart: string, periodEnd: string): string {
  return `inv04:${companyId}:${branchId}:${periodStart}:${periodEnd}`;
}

export async function freezeInventoryPeriodSnapshot(params: {
  companyId: string;
  branchId: string;
  periodStart: string;
  periodEnd: string;
  actorId: string;
  actorRole: string;
  closeReason?: string | null;
}): Promise<InventoryPeriodSnapshotRow> {
  if (!roleIsAtLeast(params.actorRole, INVENTORY_SNAPSHOT_CLOSE_MIN_ROLE)) {
    throw ApiError.forbidden(
      `Congelar el costo y varianza del período exige rol >= ${INVENTORY_SNAPSHOT_CLOSE_MIN_ROLE}.`,
    );
  }

  const windowCheck = validateInventorySnapshotWindow(params.periodStart, params.periodEnd);
  if (!windowCheck.valid) {
    throw ApiError.badRequest(windowCheck.error ?? "Período inválido.");
  }

  const periodStartDate = new Date(`${params.periodStart}T00:00:00.000Z`);
  const periodEndDate = new Date(`${params.periodEnd}T23:59:59.999Z`);

  return db.transaction(async (tx) => {
    // Serializar cierres/reaperturas concurrentes para el mismo (company, branch, period).
    const lockKey = advisoryKeyForPeriod(
      params.companyId,
      params.branchId,
      params.periodStart,
      params.periodEnd,
    );
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [[branch], [company]] = await Promise.all([
      tx
        .select({
          id: branches.id,
          companyId: branches.companyId,
          costingMethod: branches.costingMethod,
        })
        .from(branches)
        .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
        .limit(1),
      tx
        .select({ costingMethod: companies.costingMethod })
        .from(companies)
        .where(eq(companies.id, params.companyId))
        .limit(1),
    ]);

    if (!branch) {
      throw ApiError.notFound("Sucursal no encontrada para la empresa.");
    }

    // Verificar si ya existe un snapshot ACTIVE para este período.
    const [existingActive] = await tx
      .select({ id: inventoryPeriodSnapshots.id, version: inventoryPeriodSnapshots.version })
      .from(inventoryPeriodSnapshots)
      .where(
        and(
          eq(inventoryPeriodSnapshots.companyId, params.companyId),
          eq(inventoryPeriodSnapshots.branchId, params.branchId),
          eq(inventoryPeriodSnapshots.periodStart, params.periodStart),
          eq(inventoryPeriodSnapshots.periodEnd, params.periodEnd),
          eq(inventoryPeriodSnapshots.status, "ACTIVE"),
        ),
      )
      .limit(1);

    if (existingActive) {
      throw ApiError.conflict(
        `El período ${params.periodStart}..${params.periodEnd} ya está congelado (v${existingActive.version}). Reábrelo con motivo antes de generar una nueva versión.`,
      );
    }

    // Dependencia INV-03: no congelar si hay conteos completados con ajustes PENDING.
    const countsInPeriod = await tx
      .select({
        id: workflowInstances.id,
        data: workflowInstances.data,
      })
      .from(workflowInstances)
      .where(
        and(
          eq(workflowInstances.branchId, params.branchId),
          eq(workflowInstances.status, "COMPLETED"),
          gte(workflowInstances.completedAt, periodStartDate),
          lte(workflowInstances.completedAt, periodEndDate),
        ),
      );

    const pendingCountIds: string[] = [];
    const approvedCountIds: string[] = [];
    for (const c of countsInPeriod) {
      const data = (c.data as Record<string, unknown> | null) ?? {};
      const status = data.adjustmentsStatus;
      if (status === "PENDING") {
        pendingCountIds.push(c.id);
      } else if (status === "APPLIED" || status === "NONE") {
        approvedCountIds.push(c.id);
      }
    }

    if (pendingCountIds.length > 0) {
      throw ApiError.conflict(
        `No se puede congelar el período: existen ${pendingCountIds.length} conteo(s) físico(s) pendientes de revisión/aprobación (INV-03).`,
        { pendingStockCountIds: pendingCountIds },
      );
    }

    // Resolver método de costeo efectivo (sucursal > empresa > LAST_COST).
    const companyMethod: InventorySnapshotCostingMethod =
      company?.costingMethod === "AVERAGE_COST" ? "AVERAGE_COST" : "LAST_COST";
    const costingMethod: InventorySnapshotCostingMethod =
      branch.costingMethod === "AVERAGE_COST"
        ? "AVERAGE_COST"
        : branch.costingMethod === "LAST_COST"
          ? "LAST_COST"
          : companyMethod;

    // Leer movimientos del período y sus valoraciones congeladas (si existen).
    const rawMovements = await tx
      .select({
        id: inventoryMovements.id,
        itemId: inventoryMovements.itemId,
        type: inventoryMovements.type,
        quantityChange: inventoryMovements.quantityChange,
      })
      .from(inventoryMovements)
      .where(
        and(
          eq(inventoryMovements.branchId, params.branchId),
          gte(inventoryMovements.timestamp, periodStartDate),
          lte(inventoryMovements.timestamp, periodEndDate),
        ),
      );

    const movementIds = rawMovements.map((m) => m.id);
    const frozenByMovementId = new Map<string, number>();
    if (movementIds.length > 0) {
      const reg = await tx.execute(
        sql`SELECT to_regclass('accounting_inventory_valuations') AS reg`,
      );
      const regRows = (
        Array.isArray(reg)
          ? reg
          : ((reg as unknown as { rows?: Array<{ reg?: string | null }> }).rows ?? [])
      ) as Array<{ reg?: string | null }>;
      if (regRows[0]?.reg) {
        const valuations = await tx
          .select({
            movementId: accountingInventoryValuations.movementId,
            amountCents: accountingInventoryValuations.amountCents,
          })
          .from(accountingInventoryValuations)
          .where(
            and(
              eq(accountingInventoryValuations.companyId, params.companyId),
              inArray(accountingInventoryValuations.movementId, movementIds),
            ),
          );
        for (const v of valuations) {
          if (v.amountCents !== null && v.amountCents !== undefined) {
            frozenByMovementId.set(v.movementId, Number(v.amountCents));
          }
        }
      }
    }

    const itemIds = [...new Set(rawMovements.map((m) => m.itemId))];
    const itemsById = new Map<string, SnapshotItemCatalogInput>();
    if (itemIds.length > 0) {
      const itemRows = await tx
        .select({
          id: inventoryItems.id,
          sku: inventoryItems.sku,
          name: inventoryItems.name,
          unit: inventoryItems.unit,
          lastCost: inventoryItems.lastCost,
          averageCost: inventoryItems.averageCost,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.companyId, params.companyId),
            inArray(inventoryItems.id, itemIds),
          ),
        );
      for (const item of itemRows) {
        itemsById.set(item.id, {
          id: item.id,
          sku: item.sku ?? null,
          name: item.name,
          unit: item.unit,
          lastCostCents: item.lastCost ?? null,
          averageCostCents: item.averageCost ?? null,
        });
      }
    }

    const movementsInput: SnapshotMovementInput[] = rawMovements.map((m) => ({
      id: m.id,
      itemId: m.itemId,
      type: m.type,
      quantityChange: Number(m.quantityChange),
      frozenAmountCents: frozenByMovementId.get(m.id) ?? null,
    }));

    const computed = computeInventoryPeriodSnapshot({
      costingMethod,
      movements: movementsInput,
      itemsById,
      stockCountInstanceIds: approvedCountIds,
    });

    const [maxVerRow] = await tx
      .select({
        maxVer: sql<number>`COALESCE(MAX(${inventoryPeriodSnapshots.version}), 0)::int`,
      })
      .from(inventoryPeriodSnapshots)
      .where(
        and(
          eq(inventoryPeriodSnapshots.companyId, params.companyId),
          eq(inventoryPeriodSnapshots.branchId, params.branchId),
          eq(inventoryPeriodSnapshots.periodStart, params.periodStart),
          eq(inventoryPeriodSnapshots.periodEnd, params.periodEnd),
        ),
      );
    const nextVersion = Number(maxVerRow?.maxVer ?? 0) + 1;

    const closeReason =
      params.closeReason && params.closeReason.trim().length >= 4
        ? params.closeReason.trim()
        : `Cierre de costo y varianza ${params.periodStart}..${params.periodEnd} (v${nextVersion})`;

    const [inserted] = await tx
      .insert(inventoryPeriodSnapshots)
      .values({
        companyId: params.companyId,
        branchId: params.branchId,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        version: nextVersion,
        status: "ACTIVE",
        costingMethod: computed.costingMethod,
        currency: "MXN",
        fingerprint: computed.fingerprint,
        usageCostCents: computed.usageCostCents,
        wasteCostCents: computed.wasteCostCents,
        adjustmentCostCents: computed.adjustmentCostCents,
        receivingCostCents: computed.receivingCostCents,
        varianceCostCents: computed.varianceCostCents,
        wastePercentBps: computed.wastePercentBps,
        usedCostFallback: computed.usedCostFallback,
        sources: computed.sources,
        itemLines: computed.itemLines,
        closedBy: params.actorId,
        closeReason,
      })
      .returning();

    await AuditService.logCriticalInventoryAction(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        action: "CREATE",
        entityType: "ADJUSTMENT",
        entityId: inserted.id,
        oldValue: null,
        newValue: {
          version: nextVersion,
          status: "ACTIVE",
          periodStart: params.periodStart,
          periodEnd: params.periodEnd,
          costingMethod: computed.costingMethod,
          usageCostCents: computed.usageCostCents,
          wasteCostCents: computed.wasteCostCents,
          adjustmentCostCents: computed.adjustmentCostCents,
          varianceCostCents: computed.varianceCostCents,
          fingerprint: computed.fingerprint,
        },
        performedBy: params.actorId,
        reason: closeReason,
        metadata: {
          source: "INV-04_PERIOD_SNAPSHOT_CLOSE",
          version: nextVersion,
          periodStart: params.periodStart,
          periodEnd: params.periodEnd,
          fingerprint: computed.fingerprint,
        },
      },
      tx,
    );

    return inserted;
  });
}

export async function reopenInventoryPeriodSnapshot(params: {
  companyId: string;
  branchId: string;
  periodStart: string;
  periodEnd: string;
  actorId: string;
  actorRole: string;
  reason: string;
}): Promise<InventoryPeriodSnapshotRow> {
  const check = validateInventorySnapshotReopen({
    actorRole: params.actorRole,
    reason: params.reason,
  });
  if ("error" in check) {
    throw check.statusCode === 403
      ? ApiError.forbidden(check.error)
      : ApiError.badRequest(check.error);
  }

  return db.transaction(async (tx) => {
    const lockKey = advisoryKeyForPeriod(
      params.companyId,
      params.branchId,
      params.periodStart,
      params.periodEnd,
    );
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const [active] = await tx
      .select()
      .from(inventoryPeriodSnapshots)
      .where(
        and(
          eq(inventoryPeriodSnapshots.companyId, params.companyId),
          eq(inventoryPeriodSnapshots.branchId, params.branchId),
          eq(inventoryPeriodSnapshots.periodStart, params.periodStart),
          eq(inventoryPeriodSnapshots.periodEnd, params.periodEnd),
          eq(inventoryPeriodSnapshots.status, "ACTIVE"),
        ),
      )
      .for("update");

    if (!active) {
      throw ApiError.notFound(
        `No existe un snapshot activo para ${params.periodStart}..${params.periodEnd} en esta sucursal.`,
      );
    }

    const now = new Date();
    const [reopened] = await tx
      .update(inventoryPeriodSnapshots)
      .set({
        status: "SUPERSEDED",
        reopenedBy: params.actorId,
        reopenedAt: now,
        reopenReason: check.reason,
      })
      .where(eq(inventoryPeriodSnapshots.id, active.id))
      .returning();

    await AuditService.logCriticalInventoryAction(
      {
        companyId: params.companyId,
        branchId: params.branchId,
        action: "UPDATE",
        entityType: "ADJUSTMENT",
        entityId: active.id,
        oldValue: {
          version: active.version,
          status: "ACTIVE",
          fingerprint: active.fingerprint,
        },
        newValue: {
          version: active.version,
          status: "SUPERSEDED",
          reopenedBy: params.actorId,
          reopenReason: check.reason,
        },
        performedBy: params.actorId,
        reason: check.reason,
        metadata: {
          source: "INV-04_PERIOD_SNAPSHOT_REOPEN",
          version: active.version,
          periodStart: params.periodStart,
          periodEnd: params.periodEnd,
        },
      },
      tx,
    );

    return reopened;
  });
}

/**
 * Lectura histórica congelada: lee exclusivamente `inventory_period_snapshots`.
 * Nunca consulta ni recalcula contra `inventory_items.last_cost` o `average_cost`.
 */
export async function getFrozenInventoryPeriodSnapshot(params: {
  companyId: string;
  branchId: string;
  periodStart: string;
  periodEnd: string;
  version?: number;
}): Promise<InventoryPeriodSnapshotRow | null> {
  const conditions = [
    eq(inventoryPeriodSnapshots.companyId, params.companyId),
    eq(inventoryPeriodSnapshots.branchId, params.branchId),
    eq(inventoryPeriodSnapshots.periodStart, params.periodStart),
    eq(inventoryPeriodSnapshots.periodEnd, params.periodEnd),
  ];
  if (params.version !== undefined) {
    conditions.push(eq(inventoryPeriodSnapshots.version, params.version));
  } else {
    conditions.push(eq(inventoryPeriodSnapshots.status, "ACTIVE"));
  }

  const [row] = await db
    .select()
    .from(inventoryPeriodSnapshots)
    .where(and(...conditions))
    .limit(1);

  return row ?? null;
}

export async function listInventoryPeriodSnapshotVersions(params: {
  companyId: string;
  branchId: string;
  periodStart?: string;
  periodEnd?: string;
}): Promise<InventoryPeriodSnapshotRow[]> {
  const conditions = [
    eq(inventoryPeriodSnapshots.companyId, params.companyId),
    eq(inventoryPeriodSnapshots.branchId, params.branchId),
  ];
  if (params.periodStart) {
    conditions.push(eq(inventoryPeriodSnapshots.periodStart, params.periodStart));
  }
  if (params.periodEnd) {
    conditions.push(eq(inventoryPeriodSnapshots.periodEnd, params.periodEnd));
  }

  return db
    .select()
    .from(inventoryPeriodSnapshots)
    .where(and(...conditions))
    .orderBy(
      desc(inventoryPeriodSnapshots.periodEnd),
      desc(inventoryPeriodSnapshots.version),
    );
}
