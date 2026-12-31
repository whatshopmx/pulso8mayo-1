/**
 * Motor de Control Teórico vs. Real (`INVENTORY_DIFF`) para grupos restauranteros / QSR.
 *
 * Fórmula canónica por SKU y período:
 *   Consumo Real = Inventario Inicial + Compras + Traspasos Entrantes − Traspasos Salientes − Inventario Final
 *   Varianza     = Consumo Real − Consumo Teórico (POS × escandallo)
 *
 * Umbrales QSR estándar sobre ventas netas:
 *   - `OK`:       |varianza % ventas| <= 1.0%
 *   - `WARNING`:  1.0% < |varianza % ventas| <= 2.0%
 *   - `CRITICAL`: |varianza % ventas| > 2.0%
 */

export type VarianceSeverity = "OK" | "WARNING" | "CRITICAL" | "INCOMPLETE_PERIOD";

export type ProbableVarianceCause =
  | "WITHIN_TOLERANCE"
  | "INCOMPLETE_COUNT"
  | "CAPTURE_OR_TRANSFER_GHOST"
  | "UNRECORDED_WASTE_OR_OVERPORTIONING"
  | "OVERPORTIONING_OR_THEFT"
  | "SURPLUS_CAPTURE_ERROR";

export interface SkuPeriodMovementInput {
  itemId: string;
  itemName: string;
  unit: string;
  /** Costo unitario en centavos (entero). */
  unitCostCents: number;
  openingQty: number | null;
  purchasesQty: number;
  transfersInQty: number;
  transfersOutQty: number;
  closingQty: number | null;
  /** Merma registrada en sistema durante el período (se distingue del faltante inexplicable). */
  recordedWasteQty?: number;
  /** Consumo teórico = Σ(unidades vendidas POS × gramaje de receta estándar). */
  theoreticalQty: number;
}

export interface SkuVarianceResult {
  itemId: string;
  itemName: string;
  unit: string;
  openingQty: number | null;
  purchasesQty: number;
  transfersNetQty: number;
  closingQty: number | null;
  actualConsumptionQty: number | null;
  theoreticalQty: number;
  recordedWasteQty: number;
  /** Varianza total (Real − Teórico). Positivo = faltante/sobreconsumo; Negativo = sobrante. */
  varianceQty: number | null;
  /** Faltante inexplicable descontando la merma ya registrada en bitácora. */
  unexplainedVarianceQty: number | null;
  actualCostCents: number | null;
  theoreticalCostCents: number;
  varianceCents: number | null;
  variancePctOfSales: number | null;
  severity: VarianceSeverity;
  probableCause: ProbableVarianceCause;
}

export interface PeriodVarianceSummary {
  branchId: string;
  periodStart: string;
  periodEnd: string;
  netSalesCents: number;
  totalActualCostCents: number;
  totalTheoreticalCostCents: number;
  totalVarianceCents: number;
  totalVariancePctOfSales: number | null;
  overallSeverity: VarianceSeverity;
  incompleteSkuCount: number;
  skus: SkuVarianceResult[];
}

function roundQty(val: number): number {
  return Math.round(val * 10000) / 10000;
}

export function classifyVarianceSeverity(
  variancePctOfSales: number | null,
  options: { warningPct?: number; criticalPct?: number } = {},
): VarianceSeverity {
  if (variancePctOfSales === null) return "INCOMPLETE_PERIOD";
  const absPct = Math.abs(variancePctOfSales);
  const warningPct = options.warningPct ?? 1.0;
  const criticalPct = options.criticalPct ?? 2.0;
  if (absPct > criticalPct) return "CRITICAL";
  if (absPct > warningPct) return "WARNING";
  return "OK";
}

function inferProbableCause(params: {
  actualConsumptionQty: number;
  varianceQty: number;
  unexplainedVarianceQty: number;
  severity: VarianceSeverity;
}): ProbableVarianceCause {
  if (params.actualConsumptionQty < 0) return "CAPTURE_OR_TRANSFER_GHOST";
  if (params.severity === "OK") return "WITHIN_TOLERANCE";
  if (params.varianceQty < 0) return "SURPLUS_CAPTURE_ERROR";
  if (params.severity === "CRITICAL" && params.unexplainedVarianceQty > 0) {
    return "OVERPORTIONING_OR_THEFT";
  }
  return "UNRECORDED_WASTE_OR_OVERPORTIONING";
}

/**
 * Calcula `INVENTORY_DIFF` por SKU y el consolidado del período contra ventas netas.
 */
export function computePeriodInventoryVariance(params: {
  branchId: string;
  periodStart: string;
  periodEnd: string;
  netSalesCents: number;
  items: readonly SkuPeriodMovementInput[];
  warningPct?: number;
  criticalPct?: number;
}): PeriodVarianceSummary {
  const { branchId, periodStart, periodEnd, netSalesCents, items, warningPct, criticalPct } = params;

  let totalActualCostCents = 0;
  let totalTheoreticalCostCents = 0;
  let totalVarianceCents = 0;
  let incompleteSkuCount = 0;

  const skus: SkuVarianceResult[] = items.map((item) => {
    const transfersNetQty = roundQty(item.transfersInQty - item.transfersOutQty);
    const recordedWasteQty = roundQty(item.recordedWasteQty ?? 0);
    const theoreticalCostCents = Math.round(item.theoreticalQty * item.unitCostCents);
    totalTheoreticalCostCents += theoreticalCostCents;

    if (item.openingQty === null || item.closingQty === null) {
      incompleteSkuCount++;
      return {
        itemId: item.itemId,
        itemName: item.itemName,
        unit: item.unit,
        openingQty: item.openingQty,
        purchasesQty: roundQty(item.purchasesQty),
        transfersNetQty,
        closingQty: item.closingQty,
        actualConsumptionQty: null,
        theoreticalQty: roundQty(item.theoreticalQty),
        recordedWasteQty,
        varianceQty: null,
        unexplainedVarianceQty: null,
        actualCostCents: null,
        theoreticalCostCents,
        varianceCents: null,
        variancePctOfSales: null,
        severity: "INCOMPLETE_PERIOD",
        probableCause: "INCOMPLETE_COUNT",
      };
    }

    const actualConsumptionQty = roundQty(
      item.openingQty + item.purchasesQty + item.transfersInQty - item.transfersOutQty - item.closingQty,
    );
    const varianceQty = roundQty(actualConsumptionQty - item.theoreticalQty);
    const unexplainedVarianceQty = roundQty(varianceQty - recordedWasteQty);
    const actualCostCents = Math.round(actualConsumptionQty * item.unitCostCents);
    const varianceCents = actualCostCents - theoreticalCostCents;

    totalActualCostCents += actualCostCents;
    totalVarianceCents += varianceCents;

    const variancePctOfSales =
      netSalesCents > 0 ? Math.round((varianceCents / netSalesCents) * 10000) / 100 : null;

    const severity =
      actualConsumptionQty < 0
        ? "CRITICAL"
        : classifyVarianceSeverity(variancePctOfSales, { warningPct, criticalPct });

    const probableCause = inferProbableCause({
      actualConsumptionQty,
      varianceQty,
      unexplainedVarianceQty,
      severity,
    });

    return {
      itemId: item.itemId,
      itemName: item.itemName,
      unit: item.unit,
      openingQty: roundQty(item.openingQty),
      purchasesQty: roundQty(item.purchasesQty),
      transfersNetQty,
      closingQty: roundQty(item.closingQty),
      actualConsumptionQty,
      theoreticalQty: roundQty(item.theoreticalQty),
      recordedWasteQty,
      varianceQty,
      unexplainedVarianceQty,
      actualCostCents,
      theoreticalCostCents,
      varianceCents,
      variancePctOfSales,
      severity,
      probableCause,
    };
  });

  const totalVariancePctOfSales =
    netSalesCents > 0 && incompleteSkuCount < items.length
      ? Math.round((totalVarianceCents / netSalesCents) * 10000) / 100
      : null;

  const overallSeverity =
    incompleteSkuCount === items.length && items.length > 0
      ? "INCOMPLETE_PERIOD"
      : classifyVarianceSeverity(totalVariancePctOfSales, { warningPct, criticalPct });

  return {
    branchId,
    periodStart,
    periodEnd,
    netSalesCents,
    totalActualCostCents,
    totalTheoreticalCostCents,
    totalVarianceCents,
    totalVariancePctOfSales,
    overallSeverity,
    incompleteSkuCount,
    skus,
  };
}
