/**
 * QSR-INV-03 (Tasks 4 & 5) — Política de déficit diferido en ventas POS y
 * conciliación automática al recibir mercancía.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  inventoryBatches,
  inventoryConsumptionShortfalls,
  inventoryMovements,
  tenantOperatingConfig,
} from "@/lib/db/schema";
import type { SaleShortfallPolicy } from "@/lib/db/schema/inventory-shortfalls";
import type { DbExecutor } from "./fefo-allocator";

const EPS = 0.00005;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

/**
 * Resuelve el valor persistido de `tenant_operating_config.sale_shortfall_policy`.
 * Cualquier valor nulo o desconocido conserva `'BLOCK'` (compatibilidad segura).
 */
export function resolveSaleShortfallPolicy(raw?: string | null): SaleShortfallPolicy {
  return raw === "DEFER_RECONCILE" ? "DEFER_RECONCILE" : "BLOCK";
}

function isUndefinedTableOrColumn(error: unknown): boolean {
  let current: unknown = error;
  for (let i = 0; i < 5 && current; i++) {
    if (typeof current === "object" && current !== null) {
      const code = (current as { code?: unknown }).code;
      if (code === "42P01" || code === "42703") return true;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

/**
 * Consulta la política vigente de la empresa dentro de la transacción activa.
 * Si el entorno de pruebas parcial (PGlite) no creó `tenant_operating_config`
 * o la columna, degrada de forma segura a `'BLOCK'`.
 */
export async function getCompanySaleShortfallPolicy(
  tx: Pick<DbExecutor, "select" | "execute">,
  companyId: string,
): Promise<SaleShortfallPolicy> {
  try {
    const schemaCheck = await tx.execute<{ hasColumn: boolean }>(sql`
      SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'tenant_operating_config'
          AND column_name = 'sale_shortfall_policy'
      ) AS "hasColumn"
    `);
    if (!schemaCheck.rows[0]?.hasColumn) return "BLOCK";

    const [row] = await tx
      .select({ policy: tenantOperatingConfig.saleShortfallPolicy })
      .from(tenantOperatingConfig)
      .where(eq(tenantOperatingConfig.companyId, companyId))
      .limit(1);

    return resolveSaleShortfallPolicy(row?.policy);
  } catch (error) {
    if (isUndefinedTableOrColumn(error)) return "BLOCK";
    throw error;
  }
}

export async function isShortfallsTableInstalled(
  tx: Pick<DbExecutor, "execute">,
): Promise<boolean> {
  try {
    const res = await tx.execute<{ installed: boolean }>(
      sql`SELECT to_regclass('public.inventory_consumption_shortfalls') IS NOT NULL AS installed`,
    );
    return Boolean(res.rows[0]?.installed);
  } catch {
    return false;
  }
}

export interface RecordedSaleShortfall {
  id: string;
  itemId: string;
  unit: string;
  shortfallQuantity: string;
}

/**
 * Persiste un déficit abierto originado por una revisión de venta POS.
 */
export async function recordSaleShortfall(
  tx: DbExecutor,
  params: {
    companyId: string;
    branchId: string;
    itemId: string;
    unit: string;
    identityId: string;
    saleRevision: number;
    quantity: number;
  },
): Promise<RecordedSaleShortfall> {
  const qty = r4(params.quantity).toFixed(4);
  const [inserted] = await tx
    .insert(inventoryConsumptionShortfalls)
    .values({
      companyId: params.companyId,
      branchId: params.branchId,
      itemId: params.itemId,
      unit: params.unit,
      identityId: params.identityId,
      saleRevision: params.saleRevision,
      shortfallQuantity: qty,
      remainingQuantity: qty,
      status: "OPEN",
    })
    .returning({
      id: inventoryConsumptionShortfalls.id,
      itemId: inventoryConsumptionShortfalls.itemId,
      unit: inventoryConsumptionShortfalls.unit,
      shortfallQuantity: inventoryConsumptionShortfalls.shortfallQuantity,
    });

  return inserted;
}

/**
 * Marca como WAIVED los déficits abiertos previos de una identidad cuando una
 * nueva revisión de venta recalcula toda su demanda.
 */
export async function waiveOpenShortfallsForIdentity(
  tx: DbExecutor,
  companyId: string,
  identityId: string,
): Promise<void> {
  if (!(await isShortfallsTableInstalled(tx))) return;
  await tx
    .update(inventoryConsumptionShortfalls)
    .set({
      status: "WAIVED",
      remainingQuantity: "0.0000",
      reconciledAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(inventoryConsumptionShortfalls.companyId, companyId),
        eq(inventoryConsumptionShortfalls.identityId, identityId),
        inArray(inventoryConsumptionShortfalls.status, ["OPEN", "PARTIAL"]),
      ),
    );
}

/**
 * Lee déficits abiertos o parciales por identidad para que `checkAllocations`
 * reconozca el faltante registrado explícitamente en modo `DEFER_RECONCILE`.
 */
export async function getOpenShortfallsForIdentity(
  tx: DbExecutor,
  companyId: string,
  identityId: string,
): Promise<Array<{ itemId: string; unit: string; remainingQuantity: string }>> {
  if (!(await isShortfallsTableInstalled(tx))) return [];
  return tx
    .select({
      itemId: inventoryConsumptionShortfalls.itemId,
      unit: inventoryConsumptionShortfalls.unit,
      remainingQuantity: inventoryConsumptionShortfalls.remainingQuantity,
    })
    .from(inventoryConsumptionShortfalls)
    .where(
      and(
        eq(inventoryConsumptionShortfalls.companyId, companyId),
        eq(inventoryConsumptionShortfalls.identityId, identityId),
        inArray(inventoryConsumptionShortfalls.status, ["OPEN", "PARTIAL"]),
      ),
    );
}

export interface ReconcileShortfallsResult {
  reconciledCount: number;
  reconciledQuantity: number;
  remainingBatchQuantity: number;
}

/**
 * Task 5: Al recibir un lote en sucursal, concilia en orden FIFO los déficits
 * `OPEN`/`PARTIAL` pendientes del mismo insumo y sucursal, descontando del lote
 * recién ingresado (nunca debajo de 0) y dejando movimiento `USAGE` trazable.
 */
export async function reconcileShortfallsForReceivedBatch(
  tx: DbExecutor,
  params: {
    companyId: string;
    branchId: string;
    itemId: string;
    batchId: string;
    availableQuantity: number;
    actorId: string;
    receivingReportId: string;
  },
): Promise<ReconcileShortfallsResult> {
  if (params.availableQuantity <= EPS) {
    return {
      reconciledCount: 0,
      reconciledQuantity: 0,
      remainingBatchQuantity: Math.max(0, params.availableQuantity),
    };
  }

  if (typeof tx.execute === "function" && !(await isShortfallsTableInstalled(tx))) {
    return {
      reconciledCount: 0,
      reconciledQuantity: 0,
      remainingBatchQuantity: params.availableQuantity,
    };
  }

  let openShortfalls: Array<{
    id: string;
    remainingQuantity: string;
  }> = [];

  try {
    const query = tx
      .select({
        id: inventoryConsumptionShortfalls.id,
        remainingQuantity: inventoryConsumptionShortfalls.remainingQuantity,
      })
      .from(inventoryConsumptionShortfalls)
      .where(
        and(
          eq(inventoryConsumptionShortfalls.companyId, params.companyId),
          eq(inventoryConsumptionShortfalls.branchId, params.branchId),
          eq(inventoryConsumptionShortfalls.itemId, params.itemId),
          inArray(inventoryConsumptionShortfalls.status, ["OPEN", "PARTIAL"]),
        ),
      )
      .orderBy(asc(inventoryConsumptionShortfalls.createdAt), asc(inventoryConsumptionShortfalls.id));

    openShortfalls = typeof query.for === "function" ? await query.for("update") : await query;
  } catch (error) {
    if (isUndefinedTableOrColumn(error)) {
      return {
        reconciledCount: 0,
        reconciledQuantity: 0,
        remainingBatchQuantity: params.availableQuantity,
      };
    }
    throw error;
  }

  if (openShortfalls.length === 0) {
    return {
      reconciledCount: 0,
      reconciledQuantity: 0,
      remainingBatchQuantity: params.availableQuantity,
    };
  }

  let remainingBatch = r4(params.availableQuantity);
  let totalReconciled = 0;
  let reconciledCount = 0;

  for (const sf of openShortfalls) {
    if (remainingBatch <= EPS) break;
    const needed = r4(Number(sf.remainingQuantity));
    if (!Number.isFinite(needed) || needed <= EPS) continue;

    const take = r4(Math.min(remainingBatch, needed));
    if (take <= EPS) continue;

    const nextShortfallRemaining = r4(Math.max(0, needed - take));
    const nextStatus = nextShortfallRemaining <= EPS ? "RECONCILED" : "PARTIAL";

    await tx
      .update(inventoryBatches)
      .set({
        currentQuantity: sql`${inventoryBatches.currentQuantity} - ${take.toFixed(4)}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryBatches.id, params.batchId),
          eq(inventoryBatches.branchId, params.branchId),
          eq(inventoryBatches.itemId, params.itemId),
        ),
      );

    await tx.insert(inventoryMovements).values({
      branchId: params.branchId,
      itemId: params.itemId,
      batchId: params.batchId,
      type: "USAGE",
      quantityChange: (-take).toFixed(4),
      referenceId: `shortfall-reconcile:${sf.id}`,
      performedBy: params.actorId,
      reason: `Conciliación de déficit POS con recepción ${params.receivingReportId}`,
    });

    await tx
      .update(inventoryConsumptionShortfalls)
      .set({
        remainingQuantity: nextShortfallRemaining.toFixed(4),
        status: nextStatus,
        reconciledAt: nextStatus === "RECONCILED" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(inventoryConsumptionShortfalls.id, sf.id));

    remainingBatch = r4(Math.max(0, remainingBatch - take));
    totalReconciled = r4(totalReconciled + take);
    reconciledCount += 1;
  }

  return {
    reconciledCount,
    reconciledQuantity: totalReconciled,
    remainingBatchQuantity: remainingBatch,
  };
}

export async function getOpenShortfallsSummary(
  companyId: string,
  branchId?: string,
  executor: Pick<typeof db, "select"> = db,
) {
  try {
    const conditions = [
      eq(inventoryConsumptionShortfalls.companyId, companyId),
      inArray(inventoryConsumptionShortfalls.status, ["OPEN", "PARTIAL"]),
    ];
    if (branchId) {
      conditions.push(eq(inventoryConsumptionShortfalls.branchId, branchId));
    }

    const [agg] = await executor
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(inventoryConsumptionShortfalls)
      .where(and(...conditions));

    return {
      openShortfallsCount: Number(agg?.count ?? 0),
    };
  } catch (error) {
    if (isUndefinedTableOrColumn(error)) {
      return { openShortfallsCount: 0 };
    }
    throw error;
  }
}
