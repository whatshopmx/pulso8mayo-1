/**
 * Reglas puras HORECA México para Flujo de Efectivo (Fase 2 de remediación):
 *
 * 1. Compromiso neto de OC (`computeRemainingPoCommitmentCents`): evita doble
 *    conteo cuando una OC en `PARTIALLY_RECEIVED` ya tiene facturas recibidas.
 * 2. Entradas netas con comisiones y desfase de liquidación TPV/Apps
 *    (`computeNetInflowProfile` / `projectDailyInflows`):
 *    - Efectivo: T+0 (0% comisión)
 *    - Tarjeta/TPV: T+1, descontando tasa configurada del inquilino (`tpv`) + IVA
 *    - Agregadores (Rappi, Uber Eats, DiDi, etc.): T+7 (ciclo semanal), descontando
 *      tasa configurada + IVA. Sin tarifa configurada no se inventa tasa.
 *    - Sin desglose de medios de pago: fallback transparente a T+0 bruto declarado.
 * 3. Frecuencia de nómina (semanal los viernes vs quincenal días 15/30) y
 *    obligaciones fiscales estimadas del día 17 (IMSS/ISN + IVA trasladado).
 */

export interface HistoricalCutForCashFlow {
  businessDate: string;
  totalSales: number;
  cashSales: number | null;
  cardSales: number | null;
  otherPayments: number | null;
  aggregatorSales: Record<string, number> | null;
  taxAmount: number | null;
}

export interface ChannelRateSummary {
  channel: string;
  rateBps: number;
  vatBps: number;
}

export interface NetInflowAdjustmentSummary {
  settlementAdjusted: boolean;
  /** Comisión promedio estimada descontada por día de historial (en centavos). */
  avgDailyCommissionCents: number;
  /** Porcentaje de venta histórica con desglose de medio de pago. */
  breakdownCoveragePercent: number;
  /** Nota legible para UI declarando si las entradas son netas/desfasadas o brutas T+0. */
  adjustmentNote: string;
}

/**
 * Task 4: Monto pendiente real de una OC descontando facturas ya recibidas
 * (pagadas o por pagar) ligadas a esa misma OC.
 */
export function computeRemainingPoCommitmentCents(
  poTotalCents: number,
  invoicedForPoCents: number,
): number {
  if (!Number.isFinite(poTotalCents) || poTotalCents <= 0) return 0;
  const invoiced = Number.isFinite(invoicedForPoCents) && invoicedForPoCents > 0 ? invoicedForPoCents : 0;
  return Math.max(0, Math.round(poTotalCents - invoiced));
}

/**
 * Monto comprometido pendiente de una Orden de Servicio descontando CFDIs ya
 * asociados (`destination = 'SERVICE_ORDER'`) para evitar doble conteo.
 */
export function computeRemainingServiceOrderCommitmentCents(
  serviceOrderAmountCents: number,
  invoicedForOrderCents: number,
): number {
  return computeRemainingPoCommitmentCents(serviceOrderAmountCents, invoicedForOrderCents);
}

function effectiveCommissionCents(grossCents: number, rate?: ChannelRateSummary): number {
  if (!rate || grossCents <= 0 || rate.rateBps <= 0) return 0;
  const baseFee = (grossCents * rate.rateBps) / 10_000;
  const vatOnFee = (baseFee * Math.max(0, rate.vatBps)) / 10_000;
  return Math.round(baseFee + vatOnFee);
}

function normalizeChannelKey(raw: string): string {
  const k = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (k === "ubereats" || k === "uber") return "uber_eats";
  if (k === "didifood" || k === "didi_food") return "didi";
  return k;
}

export interface DayInflowSplit {
  cashNetCents: number;
  cardNetCents: number;
  aggregatorNetCents: number;
  commissionCents: number;
  hasBreakdown: boolean;
}

/**
 * Desglosa un día de ventas históricas en sus tres velocidades de cobro:
 * efectivo (T+0), tarjeta/TPV (T+1) y agregadores (T+7), descontando únicamente
 * las tarifas realmente configuradas por el inquilino.
 */
export function splitCutInflow(
  cut: HistoricalCutForCashFlow,
  rateByChannel: Map<string, ChannelRateSummary>,
): DayInflowSplit {
  const hasBreakdown =
    cut.cashSales !== null ||
    cut.cardSales !== null ||
    (cut.aggregatorSales !== null && Object.keys(cut.aggregatorSales).length > 0);

  if (!hasBreakdown) {
    return {
      cashNetCents: Math.max(0, cut.totalSales),
      cardNetCents: 0,
      aggregatorNetCents: 0,
      commissionCents: 0,
      hasBreakdown: false,
    };
  }

  const cashGross = Math.max(0, cut.cashSales ?? 0);
  const cardGross = Math.max(0, cut.cardSales ?? 0);

  let aggGross = 0;
  let aggFee = 0;
  if (cut.aggregatorSales && typeof cut.aggregatorSales === "object") {
    for (const [rawChannel, rawAmount] of Object.entries(cut.aggregatorSales)) {
      const amt = Math.max(0, Number(rawAmount) || 0);
      if (amt <= 0) continue;
      aggGross += amt;
      const rate = rateByChannel.get(normalizeChannelKey(rawChannel));
      aggFee += effectiveCommissionCents(amt, rate);
    }
  }

  const tpvRate = rateByChannel.get("tpv");
  const cardFee = effectiveCommissionCents(cardGross, tpvRate);

  // Cualquier remanente no clasificado en totalSales (p. ej. transferencias/vales) entra en T+0.
  const classified = cashGross + cardGross + aggGross;
  const residual = Math.max(0, cut.totalSales - classified);

  return {
    cashNetCents: cashGross + residual,
    cardNetCents: Math.max(0, cardGross - cardFee),
    aggregatorNetCents: Math.max(0, aggGross - aggFee),
    commissionCents: cardFee + aggFee,
    hasBreakdown: true,
  };
}

/**
 * Task 5: Construye un proyector de entradas diarias que aplica:
 * - Efectivo → T+0
 * - Tarjeta/TPV → T+1 (neto de comisión TPV configurada)
 * - Agregadores → T+7 (neto de comisiones configuradas por app)
 *
 * Para cada fecha `d` de la ventana, las entradas que realmente aterrizan en `d`
 * son: efectivo de `d` + tarjeta de `d-1` + agregadores de `d-7`.
 */
export function buildSettlementAwareInflowProjector(opts: {
  history: HistoricalCutForCashFlow[];
  actualsByDate: Map<string, HistoricalCutForCashFlow>;
  rates: ChannelRateSummary[];
  inflowBasis: "SEASONAL" | "AVERAGE" | "NONE";
  addDays: (dateStr: string, delta: number) => string;
  dayOfWeekOf: (dateStr: string) => number;
}): {
  inflowFor: (dateStr: string) => number | null;
  summary: NetInflowAdjustmentSummary;
} {
  const { history, actualsByDate, rates, inflowBasis, addDays, dayOfWeekOf } = opts;

  if (inflowBasis === "NONE" || history.length === 0) {
    return {
      inflowFor: (dateStr) => {
        const real = actualsByDate.get(dateStr);
        return real ? real.totalSales : null;
      },
      summary: {
        settlementAdjusted: false,
        avgDailyCommissionCents: 0,
        breakdownCoveragePercent: 0,
        adjustmentNote: "Sin historial de ventas para estimar entradas ni desfase de cobro.",
      },
    };
  }

  const rateByChannel = new Map<string, ChannelRateSummary>();
  for (const r of rates) {
    const key = normalizeChannelKey(r.channel);
    if (!rateByChannel.has(key)) {
      rateByChannel.set(key, r);
    }
  }

  let totalCash = 0;
  let totalCard = 0;
  let totalAgg = 0;
  let totalCommission = 0;
  let daysWithBreakdown = 0;

  const byDow = new Map<
    number,
    { cash: number; card: number; agg: number; count: number }
  >();
  const splitByHistoryDate = new Map<string, DayInflowSplit>();

  for (const row of history) {
    const split = splitCutInflow(row, rateByChannel);
    splitByHistoryDate.set(row.businessDate, split);
    totalCash += split.cashNetCents;
    totalCard += split.cardNetCents;
    totalAgg += split.aggregatorNetCents;
    totalCommission += split.commissionCents;
    if (split.hasBreakdown) daysWithBreakdown += 1;

    const dow = dayOfWeekOf(row.businessDate);
    const acc = byDow.get(dow) ?? { cash: 0, card: 0, agg: 0, count: 0 };
    acc.cash += split.cashNetCents;
    acc.card += split.cardNetCents;
    acc.agg += split.aggregatorNetCents;
    acc.count += 1;
    byDow.set(dow, acc);
  }

  const n = history.length;
  const avgCash = Math.round(totalCash / n);
  const avgCard = Math.round(totalCard / n);
  const avgAgg = Math.round(totalAgg / n);
  const avgDailyCommissionCents = Math.round(totalCommission / n);
  const breakdownCoveragePercent = Math.round((daysWithBreakdown / n) * 100);
  const settlementAdjusted = daysWithBreakdown > 0 && (totalCard > 0 || totalAgg > 0);

  const splitForDate = (dateStr: string): DayInflowSplit => {
    const real = actualsByDate.get(dateStr);
    if (real) return splitCutInflow(real, rateByChannel);
    const hist = splitByHistoryDate.get(dateStr);
    if (hist) return hist;

    if (inflowBasis === "SEASONAL") {
      const m = byDow.get(dayOfWeekOf(dateStr));
      if (m && m.count > 0) {
        return {
          cashNetCents: Math.round(m.cash / m.count),
          cardNetCents: Math.round(m.card / m.count),
          aggregatorNetCents: Math.round(m.agg / m.count),
          commissionCents: 0,
          hasBreakdown: settlementAdjusted,
        };
      }
    }

    return {
      cashNetCents: avgCash,
      cardNetCents: avgCard,
      aggregatorNetCents: avgAgg,
      commissionCents: 0,
      hasBreakdown: settlementAdjusted,
    };
  };

  const inflowFor = (dateStr: string): number | null => {
    if (!settlementAdjusted) {
      const s = splitForDate(dateStr);
      return s.cashNetCents + s.cardNetCents + s.aggregatorNetCents;
    }

    // Efectivo aterriza el mismo día (T+0); tarjeta de ayer (T+1); apps de hace 7 días (T+7).
    const todayCash = splitForDate(dateStr).cashNetCents;
    const yesterdayCard = splitForDate(addDays(dateStr, -1)).cardNetCents;
    const lastWeekAgg = splitForDate(addDays(dateStr, -7)).aggregatorNetCents;
    return todayCash + yesterdayCard + lastWeekAgg;
  };

  const adjustmentNote = settlementAdjusted
    ? avgDailyCommissionCents > 0
      ? "Entradas ajustadas a cobro neto: efectivo T+0, tarjeta T+1 y apps T+7, descontando comisiones configuradas."
      : "Entradas ajustadas por desfase de cobro (efectivo T+0, tarjeta T+1, apps T+7). Sin tarifas de comisión configuradas."
    : "Entradas proyectadas en bruto T+0 (sin desglose de efectivo/tarjeta/apps en los cortes históricos).";

  return {
    inflowFor,
    summary: {
      settlementAdjusted,
      avgDailyCommissionCents,
      breakdownCoveragePercent,
      adjustmentNote,
    },
  };
}

/**
 * Task 6: Clasifica empleados activos en nómina semanal (si tienen `weeklySalary`
 * sin `monthlySalary`) vs. quincenal.
 */
export function partitionPayrollByFrequency(
  employees: Array<{
    monthlySalary: number | null;
    weeklySalary: number | null;
    baseSalary: number | null;
  }>,
): {
  weeklyCount: number;
  weeklyPayrollCents: number;
  biweeklyCount: number;
  biweeklyPayrollCents: number;
  monthlyTotalCents: number;
} {
  let weeklyCount = 0;
  let weeklyPayrollCents = 0;
  let biweeklyCount = 0;
  let biweeklyPayrollCents = 0;
  let monthlyTotalCents = 0;

  for (const emp of employees) {
    const hasWeeklyOnly =
      (emp.weeklySalary ?? 0) > 0 && !(emp.monthlySalary && emp.monthlySalary > 0);
    if (hasWeeklyOnly) {
      const wk = emp.weeklySalary ?? 0;
      weeklyCount += 1;
      weeklyPayrollCents += wk;
      monthlyTotalCents += Math.round((wk * 30) / 7);
    } else {
      const mo = emp.monthlySalary || (emp.baseSalary || 0) * 30;
      biweeklyCount += 1;
      biweeklyPayrollCents += Math.round(mo / 2);
      monthlyTotalCents += mo;
    }
  }

  return {
    weeklyCount,
    weeklyPayrollCents,
    biweeklyCount,
    biweeklyPayrollCents,
    monthlyTotalCents,
  };
}

/**
 * Task 6: Estima las obligaciones fiscales y patronales del día 17 del mes:
 * - IMSS + ISN estimado = nómina mensual × factor de carga patronal configurado.
 * - IVA trasladado estimado = promedio diario de `taxAmount` capturado × 30.
 * Si no hay datos/configuración, devuelve 0 (nunca inventa tasas).
 */
export function estimateDay17Obligations(opts: {
  monthlyPayrollCents: number;
  laborBurdenTotalPercent: number | null;
  avgDailyTaxAmountCents: number | null;
}): {
  imssIsnCents: number;
  ivaCents: number;
  totalCents: number;
} {
  const imssIsnCents =
    opts.monthlyPayrollCents > 0 &&
    opts.laborBurdenTotalPercent !== null &&
    opts.laborBurdenTotalPercent > 0
      ? Math.round(opts.monthlyPayrollCents * (opts.laborBurdenTotalPercent / 100))
      : 0;

  const ivaCents =
    opts.avgDailyTaxAmountCents !== null && opts.avgDailyTaxAmountCents > 0
      ? Math.round(opts.avgDailyTaxAmountCents * 30)
      : 0;

  return {
    imssIsnCents,
    ivaCents,
    totalCents: imssIsnCents + ivaCents,
  };
}

export interface OpenPayrollObligationInput {
  payrollRunId: string;
  periodStart: string;
  periodEnd: string;
  remainingAmountCents: number;
}

export interface ReconciledPayrollObligationGroup {
  id: string;
  payrollRunId: string;
  periodStart: string;
  periodEnd: string;
  employeeCount: number;
  remainingAmountCents: number;
  isOverdue: boolean;
}

/**
 * Agrupa obligaciones reales abiertas de `payroll_treasury_obligations` por
 * corrida/período y calcula qué fechas de pago sintéticas deben suprimirse para
 * no cobrar la misma quincena/semana dos veces en el Flujo de Efectivo.
 */
export function reconcilePayrollProjectionWithObligations(opts: {
  openObligations: OpenPayrollObligationInput[];
  windowStart: string;
  windowEnd: string;
  addDays: (dateStr: string, delta: number) => string;
}): {
  overdueGroups: ReconciledPayrollObligationGroup[];
  inWindowGroups: ReconciledPayrollObligationGroup[];
  isDateCoveredByRealObligation: (dateStr: string) => boolean;
} {
  const byPeriod = new Map<string, ReconciledPayrollObligationGroup>();

  for (const ob of opts.openObligations) {
    if (!Number.isFinite(ob.remainingAmountCents) || ob.remainingAmountCents <= 0) continue;
    const key = `${ob.payrollRunId}:${ob.periodStart}:${ob.periodEnd}`;
    const existing = byPeriod.get(key);
    if (existing) {
      existing.employeeCount += 1;
      existing.remainingAmountCents += ob.remainingAmountCents;
    } else {
      byPeriod.set(key, {
        id: `payroll-obligation-${ob.payrollRunId}`,
        payrollRunId: ob.payrollRunId,
        periodStart: ob.periodStart,
        periodEnd: ob.periodEnd,
        employeeCount: 1,
        remainingAmountCents: ob.remainingAmountCents,
        isOverdue: ob.periodEnd < opts.windowStart,
      });
    }
  }

  const groups = [...byPeriod.values()].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const overdueGroups = groups.filter((g) => g.isOverdue);
  const inWindowGroups = groups.filter(
    (g) => g.periodEnd >= opts.windowStart && g.periodEnd <= opts.windowEnd,
  );

  // Cualquier fecha sintética de nómina que caiga dentro del período real
  // cubierto (+2 días de margen por ajuste fin de mes/viernes) se suprime.
  const coveredRanges = groups.map((g) => ({
    start: g.periodStart,
    end: opts.addDays(g.periodEnd, 2),
  }));

  const isDateCoveredByRealObligation = (dateStr: string) =>
    coveredRanges.some((r) => dateStr >= r.start && dateStr <= r.end);

  return { overdueGroups, inWindowGroups, isDateCoveredByRealObligation };
}
