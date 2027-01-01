/**
 * INV-CTL-08 — KPIs puros de control de inventario.
 *
 * Funciones sin acceso a base de datos: reciben centavos enteros y devuelven
 * ratios redondeados o `null` cuando falta el denominador. Los estados
 * explícitos (`NO_PURCHASES`, `NO_COGS`, `NO_VALUATION_HISTORY`) los compone
 * `InventoryKpiService` a partir de estos `null`.
 */

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Merma real sobre compras en puntos base (1 bps = 0.01%).
 * `compra = 0` no es 0%: es un faltante explícito (`NO_PURCHASES`).
 */
export function wasteToPurchasesBps(
  trueWasteLossCents: number,
  purchasesCents: number,
): number | null {
  if (!isPositiveFinite(purchasesCents) || !Number.isFinite(trueWasteLossCents)) {
    return null;
  }
  return Math.round((trueWasteLossCents / purchasesCents) * 10_000);
}

/**
 * Rotación de inventario del período: COGS / inventario promedio.
 * Sin COGS o sin valorización promedio no hay ratio (`NO_COGS` /
 * `NO_VALUATION_HISTORY`).
 */
export function inventoryTurnover(
  cogsCents: number,
  averageInventoryValueCents: number,
): number | null {
  if (!isPositiveFinite(cogsCents) || !isPositiveFinite(averageInventoryValueCents)) {
    return null;
  }
  return round2(cogsCents / averageInventoryValueCents);
}

/**
 * Días de inventario en mano: inventario promedio / (COGS / días del período).
 */
export function daysOnHand(
  averageInventoryValueCents: number,
  cogsCents: number,
  periodDays: number,
): number | null {
  if (
    !isPositiveFinite(averageInventoryValueCents) ||
    !isPositiveFinite(cogsCents) ||
    !isPositiveFinite(periodDays)
  ) {
    return null;
  }
  return round2(averageInventoryValueCents / (cogsCents / periodDays));
}

/**
 * Días naturales inclusivos entre dos fechas ISO `YYYY-MM-DD`.
 * Un mismo día cuenta como 1.
 */
export function periodDaysFromIsoDates(startDate: string, endDate: string): number {
  const start = Date.parse(`${startDate}T00:00:00.000Z`);
  const end = Date.parse(`${endDate}T00:00:00.000Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.floor((end - start) / 86_400_000) + 1;
}

/** Promedio entero de centavos de las valorizaciones diarias con fila. */
export function averageValuationCents(totalValueCents: number, valuationDays: number): number | null {
  if (!isPositiveFinite(valuationDays) || !Number.isFinite(totalValueCents)) return null;
  return Math.round(totalValueCents / valuationDays);
}

export interface ValuationBatchRow {
  currentQuantity: string | number;
  batchUnitCost: number | null;
  averageCost: number | null;
  lastCost: number | null;
  standardCost: number | null;
}

/**
 * Precedencia de costo por lote: `batch.unitCost → item.averageCost →
 * item.lastCost → item.standardCost`. Sólo `null` cae al siguiente; un costo
 * cero capturado es un costo válido.
 */
export function resolveValuationUnitCostCents(row: ValuationBatchRow): number {
  return row.batchUnitCost ?? row.averageCost ?? row.lastCost ?? row.standardCost ?? 0;
}

/**
 * Valorización diaria: suma de `round(qty × costo)` por lote. El redondeo es
 * por lote (no sobre el total) y el resultado queda en centavos enteros.
 */
export function computeDailyValuationCents(rows: readonly ValuationBatchRow[]): number {
  let total = 0;
  for (const row of rows) {
    const qty = Number(row.currentQuantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    const cost = resolveValuationUnitCostCents(row);
    if (!Number.isFinite(cost) || cost < 0) continue;
    total += Math.round(qty * cost);
  }
  return total;
}
