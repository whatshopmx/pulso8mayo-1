// lib/services/inventory-snapshot-service.ts
//
// T7-T8 (`tasks/plan-conteo-produccion-merma.md`, Phase 2): congela por fecha
// el stock calculado vs contado de cada SKU de alto valor (filtro 80/20).
//
// El stock del sistema (calculado) se lee del ESTADO RESULTANTE de
// `inventory_batches` (`SUM(current_quantity) WHERE status='AVAILABLE'`) — la
// misma definición que `StockCountService.getProductsWithStock`. No se vuelve
// a restar el consumo teórico por ventas: `TheoreticalConsumptionService.consume`
// ya lo descuenta de los lotes en tiempo real (OQ-4), y restarlo aquí lo
// contaría doble. `variance` (columna generada) captura así toda la deriva
// real: merma no capturada, robos, errores de captura.

// A12 — retención: **ninguna, por ahora, y es una decisión, no un olvido.**
// El snapshot escribe una fila por SKU de alto valor, por sucursal y por día.
// El filtro 80/20 topa los SKUs en 30, así que un grupo de 15 sucursales genera
// 30 × 15 × 365 ≈ 164 000 filas al año: irrelevante para Postgres y valioso
// —la varianza histórica es justo lo que deja ver si una sucursal mejora—. Se
// revisa si aparece un tenant que suba el tope de alto valor o si la tabla pasa
// de unos pocos millones de filas; el borrado sería por `snapshot_date` y no
// necesita más que un cron.
//
// A12 — por qué se escribe fila también para el SKU sin stock ni conteo: la
// ausencia de fila sería indistinguible de "el snapshot no corrió ese día", y un
// cero es un dato — dice que ese día no había existencias. El snapshot es una
// foto del día, no un listado de novedades.

import { withCompanyContext } from "@/lib/db/tenant-context";
import {
  inventoryItems,
  inventoryBatches,
  stockCounts,
  inventorySnapshots,
  inventoryDailyValuations,
  branches,
} from "@/lib/db/schema";
import { eq, and, sql, inArray } from "drizzle-orm";
import { roundQty } from "./stock-count-service";
import { localDateString } from "@/lib/workflows/today";
import { computeDailyValuationCents } from "@/lib/inventory/inventory-kpis";

export interface SnapshotRow {
  companyId: string;
  branchId: string;
  itemId: string;
  snapshotDate: string;
  calculatedStock: number;
  countedStock: number | null;
}

export class InventorySnapshotService {
  /**
   * Idempotente por el único `(companyId, branchId, itemId, snapshotDate)`:
   * correrlo dos veces el mismo día actualiza `calculatedStock`/`countedStock`
   * en vez de duplicar filas (AD-4).
   */
  static async buildSnapshot(companyId: string, branchId: string, date?: string | Date): Promise<number> {
    // SEC-05.inventario-monitoreo: todo el cálculo y el upsert corren bajo el
    // contexto de la empresa/sucursal. Con el rol runtime y RLS en
    // `inventory_snapshots`, sin contexto el upsert es rechazado; el dueño de
    // migración conserva su bypass.
    return withCompanyContext({ companyId, branchId }, async (tx) => {
    // A4/O-2: cuando la fecha no viene ya resuelta hay que traducir el instante
    // al día local de la SUCURSAL, no a UTC. `stock_counts.countDate` se sella
    // con ese mismo criterio, y el cruce de abajo es por igualdad de fecha: si
    // los dos lados no usan el mismo huso, el conteo de cierre no aparece.
    let snapshotDate: string;
    if (typeof date === "string") {
      snapshotDate = date;
    } else {
      const branch = await tx.query.branches.findFirst({
        where: eq(branches.id, branchId),
      });
      snapshotDate = localDateString(date ?? new Date(), branch?.timezone);
    }

    // 1. SKUs del filtro 80/20 (misma definición que el conteo de inventario).
    const items = await tx
      .select({ id: inventoryItems.id })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.companyId, companyId),
          eq(inventoryItems.active, true),
          eq(inventoryItems.isHighValue, true)
        )
      );
    if (items.length === 0) return 0;

    const itemIds = items.map((i) => i.id);

    // 2. Stock calculado: suma de lotes AVAILABLE por ítem, en una sola query.
    const stockRows = await tx
      .select({
        itemId: inventoryBatches.itemId,
        qty: sql<string>`COALESCE(sum(${inventoryBatches.currentQuantity}), 0)`,
      })
      .from(inventoryBatches)
      .where(
        and(
          eq(inventoryBatches.branchId, branchId),
          eq(inventoryBatches.status, "AVAILABLE"),
          inArray(inventoryBatches.itemId, itemIds)
        )
      )
      .groupBy(inventoryBatches.itemId);

    const calculatedByItem = new Map<string, number>(
      stockRows.map((r) => [r.itemId, roundQty(parseFloat(String(r.qty)))])
    );

    // 3. Último conteo físico del día por ítem (el más reciente gana).
    const countedRows = await tx
      .selectDistinctOn([stockCounts.itemId], {
        itemId: stockCounts.itemId,
        countedQuantity: stockCounts.countedQuantity,
      })
      .from(stockCounts)
      .where(
        and(
          // A12/O-8: el `companyId` va explícito aunque los `itemIds` ya vengan
          // de la compañía. El cruce que decide la varianza de un tenant no
          // debe depender de que otro filtro esté bien puesto.
          eq(stockCounts.companyId, companyId),
          eq(stockCounts.branchId, branchId),
          eq(stockCounts.countDate, snapshotDate),
          inArray(stockCounts.itemId, itemIds)
        )
      )
      .orderBy(stockCounts.itemId, sql`${stockCounts.createdAt} DESC`);

    const countedByItem = new Map<string, number>(
      countedRows.map((r) => [r.itemId, roundQty(parseFloat(String(r.countedQuantity)))])
    );

    // 4. Upsert: ON CONFLICT actualiza, nunca inserta duplicados.
    const rows: SnapshotRow[] = itemIds.map((itemId) => ({
      companyId,
      branchId,
      itemId,
      snapshotDate,
      calculatedStock: calculatedByItem.get(itemId) ?? 0,
      countedStock: countedByItem.get(itemId) ?? null,
    }));

    await tx
      .insert(inventorySnapshots)
      .values(
        rows.map((r) => ({
          ...r,
          calculatedStock: String(r.calculatedStock),
          countedStock: r.countedStock === null ? null : String(r.countedStock),
        }))
      )
      .onConflictDoUpdate({
        target: [
          inventorySnapshots.companyId,
          inventorySnapshots.branchId,
          inventorySnapshots.itemId,
          inventorySnapshots.snapshotDate,
        ],
        set: {
          calculatedStock: sql`excluded.calculated_stock`,
          countedStock: sql`excluded.counted_stock`,
        },
      });

    return rows.length;
    });
  }

  /**
   * INV-CTL-08: valorización diaria del inventario de la sucursal.
   *
   * Idempotente por el único `(companyId, branchId, snapshotDate)`: correrlo
   * dos veces el mismo día actualiza `valueCents` en vez de duplicar la fila.
   * Valora todos los ítems activos con lotes `AVAILABLE` y cantidad `> 0`,
   * no sólo los de alto valor. La precedencia de costo y el redondeo por lote
   * viven en `computeDailyValuationCents`.
   */
  static async buildDailyValuation(
    companyId: string,
    branchId: string,
    date?: string | Date,
  ): Promise<number> {
    return withCompanyContext({ companyId, branchId }, async (tx) => {
      let valuationDate: string;
      if (typeof date === "string") {
        valuationDate = date;
      } else {
        const branch = await tx.query.branches.findFirst({
          where: eq(branches.id, branchId),
        });
        valuationDate = localDateString(date ?? new Date(), branch?.timezone);
      }

      const rows = await tx
        .select({
          currentQuantity: inventoryBatches.currentQuantity,
          batchUnitCost: inventoryBatches.unitCost,
          averageCost: inventoryItems.averageCost,
          lastCost: inventoryItems.lastCost,
          standardCost: inventoryItems.standardCost,
        })
        .from(inventoryBatches)
        .innerJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
        .where(
          and(
            eq(inventoryItems.companyId, companyId),
            eq(inventoryItems.active, true),
            eq(inventoryBatches.branchId, branchId),
            eq(inventoryBatches.status, "AVAILABLE"),
            sql`${inventoryBatches.currentQuantity} > 0`,
          ),
        );

      const valueCents = computeDailyValuationCents(rows);

      await tx
        .insert(inventoryDailyValuations)
        .values({
          companyId,
          branchId,
          valuationDate,
          valueCents,
        })
        .onConflictDoUpdate({
          target: [
            inventoryDailyValuations.companyId,
            inventoryDailyValuations.branchId,
            inventoryDailyValuations.valuationDate,
          ],
          set: {
            valueCents: sql`excluded.value_cents`,
            updatedAt: sql`now()`,
          },
        });

      return 1;
    });
  }
}