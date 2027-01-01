/**
 * INV-CTL-04: punto de reorden (ROP) y stock de seguridad puros.
 *
 * - `computeSafetyStock`: z × desviación estándar poblacional de la serie
 *   diaria (incluyendo días con demanda cero) × sqrt(leadTimeDays).
 * - `computeReorderPoint`: demanda diaria promedio × lead time + stock de
 *   seguridad.
 *
 * Todas las cantidades son `numeric(12,4)` redondeadas a 4 decimales.
 */

export const DEFAULT_SERVICE_LEVEL_Z = 1.65;

export function round4(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 10_000) / 10_000;
}

export function computeSafetyStock(params: {
  dailyUsage: readonly number[];
  leadTimeDays: number;
  serviceLevelZ?: number;
}): number {
  const leadTimeDays = Number.isFinite(params.leadTimeDays) ? params.leadTimeDays : 0;
  if (leadTimeDays <= 0) return 0;

  const series = (params.dailyUsage ?? []).map((q) =>
    Number.isFinite(q) && q > 0 ? q : 0,
  );
  if (series.length === 0) return 0;

  const total = series.reduce((sum, q) => sum + q, 0);
  if (total <= 0) return 0;

  const mean = total / series.length;
  const variance =
    series.reduce((sum, q) => sum + (q - mean) ** 2, 0) / series.length;
  const stdDev = Math.sqrt(variance);

  const z = params.serviceLevelZ ?? DEFAULT_SERVICE_LEVEL_Z;
  if (!Number.isFinite(z) || z <= 0) return 0;

  return round4(z * stdDev * Math.sqrt(leadTimeDays));
}

export function computeReorderPoint(params: {
  avgDailyUsage: number;
  leadTimeDays: number;
  safetyStockQty: number;
}): number {
  const avgDaily = Number.isFinite(params.avgDailyUsage)
    ? Math.max(0, params.avgDailyUsage)
    : 0;
  const leadTimeDays = Number.isFinite(params.leadTimeDays)
    ? Math.max(0, params.leadTimeDays)
    : 0;
  const safetyStockQty = Number.isFinite(params.safetyStockQty)
    ? Math.max(0, params.safetyStockQty)
    : 0;

  return round4(avgDaily * leadTimeDays + safetyStockQty);
}

/**
 * INV-CTL-05: PAR recomendado por días de cobertura.
 * `max(minLevel, avgDailyDemand × targetCoverDays + safetyStockQty)`.
 */
export function computeCoveragePar(params: {
  avgDailyDemand: number;
  targetCoverDays: number;
  safetyStockQty: number;
  minLevel?: number;
}): number {
  const avgDaily = Number.isFinite(params.avgDailyDemand)
    ? Math.max(0, params.avgDailyDemand)
    : 0;
  const targetCoverDays = Number.isFinite(params.targetCoverDays)
    ? Math.max(0, params.targetCoverDays)
    : 0;
  const safetyStockQty = Number.isFinite(params.safetyStockQty)
    ? Math.max(0, params.safetyStockQty)
    : 0;
  const minLevel = Number.isFinite(params.minLevel)
    ? Math.max(0, params.minLevel as number)
    : 0;

  return round4(Math.max(minLevel, avgDaily * targetCoverDays + safetyStockQty));
}
