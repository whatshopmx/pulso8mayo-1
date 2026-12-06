// P&L Fase 2 — Food cost real por sucursal.
//
// Sustituye la constante sectorial `ventas × 0.285` por el consumo de inventario
// realmente registrado, valorizado con el método de costeo de cada sucursal.
//
// Escalera de cálculo (docs/plan-pnl-real.md Fase 2):
//
//   1. CONSUMPTION — Σ movimientos USAGE + WASTE × costo(ítem). Es el más fiel
//                    y aprovecha la configuración por sucursal que ya existe.
//                    La MERMA se reporta aparte: es el renglón que justifica el
//                    precio del producto (decisión P2 del plan).
//   2. PURCHASES   — Σ RECEIVING × costo. Proxy grueso y SESGADO: una compra
//                    adelantada infla el costo de la semana. Se marca DERIVED.
//   3. NO_DATA     — sin movimientos. El fallback sectorial lo aplica
//                    `pnl-service`, que es quien conoce las ventas.
//
// INVENTORY_DIFF (inv. inicial + compras − inv. final) queda fuera: los conteos
// se guardan como `workflow_instances`, no como una tabla de conteos, y hoy no
// hay ninguno capturado. Ver `StockCountService.getStockCountHistory`.
//
// Lo que NO se usa, y por qué:
//   - `CostingService.getVarianceReport` — devuelve `variance: 0` hardcodeado y
//     escribe en `recipes` dentro de un método de lectura.
//   - COGS teórico desde recetas (`sales_entries × getRecipeCostDetail`) —
//     verificado contra la base: `select count(*) from sales_entries` = 0. La
//     ingesta de POS llena `daily_sales_cuts` (totales por turno/canal), no
//     venta a nivel platillo. Esa vía no existe hoy.
//
// FC-14: con ACCOUNTING_INVENTORY_ENABLED=1 se usa la valoración original
// inmutable de cada movimiento capturado. Los movimientos anteriores conservan
// el cálculo al costo actual y se identifican como heredados. No se reconstruye
// un costo histórico a partir del catálogo actual.

import { db } from "@/lib/db";
import { accountingInventoryValuations, branches, companies, inventoryItems, inventoryMovements, inventoryPeriodSnapshots } from "@/lib/db/schema";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { isInventoryValuationEnabled } from "./accounting/inventory-contract";
import { withCompanyContext } from "@/lib/db/tenant-context";

export type FoodCostSource =
  | "CONSUMPTION" // movimientos USAGE + WASTE valorizados
  | "INVENTORY_DIFF" // inv. inicial + compras − inv. final (no implementado aún)
  | "PURCHASES" // RECEIVING del período (proxy grueso)
  | "SECTOR_DEFAULT"
  | "NO_DATA";

export type CostingMethod = "LAST_COST" | "AVERAGE_COST";

export interface BranchFoodCost {
  branchId: string;
  /** Consumo valorizado, SIN merma (la merma va aparte). */
  foodCostCents: number;
  /** Merma valorizada. Separada a propósito: es el número que el dueño quiere ver. */
  wasteCents: number;
  source: FoodCostSource;
  /** Método configurado para la sucursal. */
  costingMethod: CostingMethod;
  /**
   * `true` si el método configurado es AVERAGE_COST pero algún ítem no tiene
   * `average_cost` y se valorizó con `last_cost`. Degrada la confianza.
   */
  usedCostFallback: boolean;
  /** Captured movements whose original cost remains unknown; never revalued from today's catalog. */
  frozenUncostedLines?: number;
  frozenLines?: number;
  legacyLines?: number;
  /** % de días del período con al menos un movimiento de consumo registrado. */
  coveragePercent: number;
  note: string;
}

/** Acepta "YYYY-MM-DD" o un ISO completo y devuelve "YYYY-MM-DD". */
function toDayString(value: string): string {
  return value.slice(0, 10);
}

function daysBetween(startDay: string, endDay: string): number {
  const ms =
    new Date(`${endDay}T00:00:00Z`).getTime() - new Date(`${startDay}T00:00:00Z`).getTime();
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

interface MovementAggregate {
  branchId: string;
  type: string;
  /** Valorizado con `average_cost` y fallback a `last_cost`. */
  avgPreferredCents: number;
  /** Valorizado con `last_cost` y fallback a `average_cost`. */
  lastPreferredCents: number;
  /** Cantidad de líneas sin ningún costo capturado. */
  uncostedLines: number;
  /** Cantidad de líneas donde AVERAGE_COST tuvo que caer a `last_cost`. */
  avgFallbackLines: number;
  distinctDays: number;
  frozenCount: number;
  frozenUncostedCount: number;
  frozenFallbackCount: number;
  legacyCount: number;
}

/**
 * Costo de alimentos por sucursal para el período [startDate, endDate].
 *
 * Rendimiento: 3 consultas por company, independientes del número de sucursales
 * (requisito de la Fase 4). Nada de `getBranchMethod` por sucursal — el método
 * se resuelve en una sola lectura de `branches` + `companies`.
 */
export async function getFoodCostByBranch(
  companyId: string,
  startDate: string,
  endDate: string,
): Promise<BranchFoodCost[]> {
  const startDay = toDayString(startDate);
  const endDay = toDayString(endDate);
  const periodStart = new Date(`${startDay}T00:00:00Z`);
  const periodEnd = new Date(`${endDay}T23:59:59.999Z`);
  const periodDays = daysBetween(startDay, endDay);

  // 1/3 — Sucursales + método de costeo efectivo (sucursal > company > default).
  const [branchRows, [company]] = await Promise.all([
    db
      .select({ id: branches.id, costingMethod: branches.costingMethod })
      .from(branches)
      .where(eq(branches.companyId, companyId)),
    db
      .select({ costingMethod: companies.costingMethod })
      .from(companies)
      .where(eq(companies.id, companyId)),
  ]);

  if (branchRows.length === 0) return [];

  const companyMethod: CostingMethod =
    company?.costingMethod === "AVERAGE_COST" ? "AVERAGE_COST" : "LAST_COST";
  const methodByBranch = new Map<string, CostingMethod>(
    branchRows.map((b) => [
      b.id,
      b.costingMethod === "AVERAGE_COST"
        ? "AVERAGE_COST"
        : b.costingMethod === "LAST_COST"
          ? "LAST_COST"
          : companyMethod,
    ]),
  );
  const branchIds = branchRows.map((b) => b.id);

  // 2/3 — Movimientos agregados por sucursal y tipo, valorizados en el motor.
  //
  // Se calculan LAS DOS valorizaciones (promedio-primero y último-primero) en la
  // misma pasada y se elige en memoria según el método de cada sucursal. Sale
  // más barato que un CASE por sucursal y mantiene esto en UNA consulta.
  //
  // `quantity_change` es negativo en USAGE/WASTE y positivo en RECEIVING, así
  // que se toma el valor absoluto para costear.
  const frozen = isInventoryValuationEnabled();
  const qty = frozen ? sql<number>`CASE WHEN ${inventoryMovements.type}::text='USAGE' THEN -${inventoryMovements.quantityChange} ELSE ABS(${inventoryMovements.quantityChange}) END`
    : sql<number>`ABS(${inventoryMovements.quantityChange})`;
  const avgPreferred = sql<number>`COALESCE(${inventoryItems.averageCost}, ${inventoryItems.lastCost}, 0)`;
  const lastPreferred = sql<number>`COALESCE(${inventoryItems.lastCost}, ${inventoryItems.averageCost}, 0)`;
  const capturedAmount = sql<number>`COALESCE(${accountingInventoryValuations.amountCents},0)
    * CASE WHEN ${accountingInventoryValuations.kind}='USAGE_RETURN' THEN -1 ELSE 1 END`;
  const valued = (cost: typeof avgPreferred) => frozen ? sql<number>`CASE WHEN ${accountingInventoryValuations.movementId} IS NOT NULL
    THEN ${capturedAmount} ELSE ${qty}*${cost} END` : sql<number>`${qty}*${cost}`;

  const aggregate = async (source: Pick<typeof db, "select">): Promise<MovementAggregate[]> => {
    const query = source
      .select({
        branchId: inventoryMovements.branchId,
        type: sql<string>`${inventoryMovements.type}::text`,
        avgPreferredCents: sql<number>`COALESCE(SUM(${valued(avgPreferred)}),0)`,
        lastPreferredCents: sql<number>`COALESCE(SUM(${valued(lastPreferred)}),0)`,
        uncostedLines: frozen ? sql<number>`COUNT(*) FILTER (WHERE CASE WHEN ${accountingInventoryValuations.movementId} IS NOT NULL
          THEN ${accountingInventoryValuations.amountCents} IS NULL ELSE ${inventoryItems.lastCost} IS NULL AND ${inventoryItems.averageCost} IS NULL END)`
          : sql<number>`COUNT(*) FILTER (WHERE ${inventoryItems.lastCost} IS NULL AND ${inventoryItems.averageCost} IS NULL)`,
        avgFallbackLines: frozen ? sql<number>`COUNT(*) FILTER (WHERE CASE WHEN ${accountingInventoryValuations.movementId} IS NOT NULL
          THEN ${accountingInventoryValuations.costingMethod}='LAST_COST_FALLBACK' ELSE ${inventoryItems.averageCost} IS NULL AND ${inventoryItems.lastCost} IS NOT NULL END)`
          : sql<number>`COUNT(*) FILTER (WHERE ${inventoryItems.averageCost} IS NULL AND ${inventoryItems.lastCost} IS NOT NULL)`,
        distinctDays: sql<number>`COUNT(DISTINCT DATE(${inventoryMovements.timestamp}))`,
        frozenCount: frozen ? sql<number>`COUNT(${accountingInventoryValuations.movementId})` : sql<number>`0`,
        frozenUncostedCount: frozen ? sql<number>`COUNT(*) FILTER (WHERE ${accountingInventoryValuations.movementId} IS NOT NULL AND ${accountingInventoryValuations.amountCents} IS NULL)` : sql<number>`0`,
        frozenFallbackCount: frozen ? sql<number>`COUNT(*) FILTER (WHERE ${accountingInventoryValuations.costingMethod}='LAST_COST_FALLBACK')` : sql<number>`0`,
        legacyCount: frozen ? sql<number>`COUNT(*) FILTER (WHERE ${accountingInventoryValuations.movementId} IS NULL)` : sql<number>`COUNT(*)`,
      })
      .from(inventoryMovements)
      .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryMovements.itemId));
    const joined = frozen ? query.leftJoin(accountingInventoryValuations, and(eq(accountingInventoryValuations.movementId, inventoryMovements.id),
      eq(accountingInventoryValuations.companyId, companyId))) : query;
    return await joined.where(
        and(
          inArray(inventoryMovements.branchId, branchIds),
          gte(inventoryMovements.timestamp, periodStart),
          lte(inventoryMovements.timestamp, periodEnd),
        ),
      )
      .groupBy(inventoryMovements.branchId, inventoryMovements.type);
  };
  const [aggregates, snapshotRows] = await Promise.all([
    frozen ? withCompanyContext({ companyId }, aggregate) : aggregate(db),
    db
      .select({
        branchId: inventoryPeriodSnapshots.branchId,
        usageCostCents: inventoryPeriodSnapshots.usageCostCents,
        wasteCostCents: inventoryPeriodSnapshots.wasteCostCents,
        adjustmentCostCents: inventoryPeriodSnapshots.adjustmentCostCents,
        receivingCostCents: inventoryPeriodSnapshots.receivingCostCents,
        varianceCostCents: inventoryPeriodSnapshots.varianceCostCents,
        usedCostFallback: inventoryPeriodSnapshots.usedCostFallback,
        periodStart: inventoryPeriodSnapshots.periodStart,
        periodEnd: inventoryPeriodSnapshots.periodEnd,
      })
      .from(inventoryPeriodSnapshots)
      .where(
        and(
          eq(inventoryPeriodSnapshots.companyId, companyId),
          eq(inventoryPeriodSnapshots.status, "ACTIVE"),
          lte(inventoryPeriodSnapshots.periodStart, endDay),
          gte(inventoryPeriodSnapshots.periodEnd, startDay),
        ),
      ),
  ]);

  const snapshotsByBranch = new Map<
    string,
    {
      count: number;
      usageCostCents: number;
      wasteCostCents: number;
      adjustmentCostCents: number;
      receivingCostCents: number;
      varianceCostCents: number;
      usedCostFallback: boolean;
    }
  >();
  for (const s of snapshotRows) {
    const acc = snapshotsByBranch.get(s.branchId) ?? {
      count: 0,
      usageCostCents: 0,
      wasteCostCents: 0,
      adjustmentCostCents: 0,
      receivingCostCents: 0,
      varianceCostCents: 0,
      usedCostFallback: false,
    };
    acc.count += 1;
    acc.usageCostCents += Number(s.usageCostCents ?? 0);
    acc.wasteCostCents += Number(s.wasteCostCents ?? 0);
    acc.adjustmentCostCents += Number(s.adjustmentCostCents ?? 0);
    acc.receivingCostCents += Number(s.receivingCostCents ?? 0);
    acc.varianceCostCents += Number(s.varianceCostCents ?? 0);
    acc.usedCostFallback = acc.usedCostFallback || Boolean(s.usedCostFallback);
    snapshotsByBranch.set(s.branchId, acc);
  }

  const byBranch = new Map<string, Map<string, MovementAggregate>>();
  for (const a of aggregates) {
    const m = byBranch.get(a.branchId) ?? new Map<string, MovementAggregate>();
    m.set(a.type, a);
    byBranch.set(a.branchId, m);
  }

  return branchIds.map((branchId) => {
    const costingMethod = methodByBranch.get(branchId) ?? companyMethod;
    const rows = byBranch.get(branchId);

    const pick = (a: MovementAggregate | undefined) => {
      if (!a) return 0;
      return Math.round(
        Number(
          costingMethod === "AVERAGE_COST" ? a.avgPreferredCents : a.lastPreferredCents,
        ),
      );
    };

    const usage = rows?.get("USAGE");
    const waste = rows?.get("WASTE");
    const receiving = rows?.get("RECEIVING");

    const consumptionRows = [usage, waste].filter(Boolean) as MovementAggregate[];
    const frozenLines = consumptionRows.reduce((n, a) => n + Number(a.frozenCount ?? 0), 0);
    const frozenUncostedLines = consumptionRows.reduce((n, a) => n + Number(a.frozenUncostedCount ?? 0), 0);
    const legacyLines = consumptionRows.reduce((n, a) => n + Number(a.legacyCount ?? 0), 0);
    const uncosted = consumptionRows.reduce((n, a) => n + Number(a.uncostedLines), 0);
    const avgFallback =
      costingMethod === "AVERAGE_COST"
        ? consumptionRows.reduce((n, a) => n + Number(a.avgFallbackLines), 0)
        : frozen ? consumptionRows.reduce((n, a) => n + Number(a.frozenFallbackCount ?? 0), 0) : 0;

    const fallbackNote =
      avgFallback > 0
        ? ` ${avgFallback} línea(s) sin costo promedio capturado se valorizaron con el último costo.`
        : "";
    const uncostedNote =
      uncosted > frozenUncostedLines
        ? ` ${uncosted - frozenUncostedLines} línea(s) ${frozen ? "heredada(s) " : ""}de ítems sin costo alguno quedaron en $0: captura su costo para que el número cierre.`
        : "";

    // --- Escalón 1: CONSUMPTION ------------------------------------------
    if (usage || waste) {
      const foodCostCents = pick(usage);
      const wasteCents = pick(waste);
      const daysWithMovements = Math.max(
        Number(usage?.distinctDays ?? 0),
        Number(waste?.distinctDays ?? 0),
      );

      return {
        branchId,
        foodCostCents,
        wasteCents,
        source: "CONSUMPTION" as const,
        costingMethod,
        usedCostFallback: avgFallback > 0,
        ...(frozen ? { frozenLines, frozenUncostedLines, legacyLines } : {}),
        coveragePercent: Math.min(100, Math.round((daysWithMovements / periodDays) * 100)),
        note:
          `Consumo real de inventario (${daysWithMovements} de ${periodDays} días con movimientos), ` +
          (frozen ? `${frozenLines} movimiento(s) con valoración original congelada; ${legacyLines} heredado(s) al costo actual.`
            : `valorizado a ${costingMethod === "AVERAGE_COST" ? "costo promedio" : "último costo"}.`) +
          (frozenUncostedLines ? ` ${frozenUncostedLines} movimiento(s) siguen sin valor original; se excluyen del importe y la cifra es parcial.` : "") +
          `${wasteCents > 0 ? " La merma se reporta en su propio renglón." : ""}` +
          `${fallbackNote}${uncostedNote}`,
      };
    }

    // --- Escalón 2: INVENTORY_DIFF (cierres/conteos físicos congelados) ---
    const snap = snapshotsByBranch.get(branchId);
    if (snap && snap.count > 0) {
      const diffFoodCostCents =
        snap.usageCostCents > 0
          ? snap.usageCostCents
          : Math.max(0, snap.receivingCostCents + snap.adjustmentCostCents);
      const diffWasteCents = Math.max(0, snap.wasteCostCents);
      if (diffFoodCostCents > 0 || diffWasteCents > 0) {
        return {
          branchId,
          foodCostCents: diffFoodCostCents,
          wasteCents: diffWasteCents,
          source: "INVENTORY_DIFF" as const,
          costingMethod,
          usedCostFallback: snap.usedCostFallback,
          coveragePercent: 100,
          note:
            `Calculado por diferencia de inventario físico (${snap.count} cierre(s) de inventario en el período: ` +
            `inventario inicial + compras − inventario final).` +
            `${diffWasteCents > 0 ? " La merma del cierre se reporta en su propio renglón." : ""}`,
        };
      }
    }

    // --- Escalón 3: PURCHASES (proxy sesgado) -----------------------------
    if (receiving) {
      const daysWithMovements = Number(receiving.distinctDays ?? 0);
      return {
        branchId,
        foodCostCents: pick(receiving),
        wasteCents: 0,
        source: "PURCHASES" as const,
        costingMethod,
        usedCostFallback: false,
        coveragePercent: Math.min(100, Math.round((daysWithMovements / periodDays) * 100)),
        note:
          `Aproximado con las COMPRAS del período (${daysWithMovements} de ${periodDays} días con recepciones), ` +
          `no con el consumo: no hay movimientos de salida capturados. Una compra adelantada infla ` +
          `este número y una semana sin compras lo desinfla. Registra el consumo para que sea real.`,
      };
    }

    // --- Sin datos --------------------------------------------------------
    return {
      branchId,
      foodCostCents: 0,
      wasteCents: 0,
      source: "NO_DATA" as const,
      costingMethod,
      usedCostFallback: false,
      coveragePercent: 0,
      note: "Sin movimientos de inventario en el período: el food cost no se puede calcular con tus datos",
    };
  });
}
