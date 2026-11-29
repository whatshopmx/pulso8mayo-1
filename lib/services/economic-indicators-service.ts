/**
 * FIN-07 — Indicadores económicos con fórmula, base, unidad, procedencia y límites explícitos:
 * - `FIN-07.ticket`: Ticket promedio
 * - `FIN-07.prime-cost`: Prime Cost % (Food Cost + Merma + Mano de Obra / Venta Neta)
 * - `FIN-07.contribucion`: Margen de contribución ($ y %)
 * - `FIN-07.unit-economics`: Unit Economics (contribución por orden y punto de equilibrio)
 */

export type IndicatorStatus = "COMPUTED" | "MISSING_DATA" | "INVALID_INPUT";

export interface EconomicIndicator<TValue = number> {
  code: "TICKET" | "PRIME_COST" | "CONTRIBUTION" | "UNIT_ECONOMICS";
  formula: string;
  base: string;
  unit: string;
  provenance: string;
  coveragePercent: number;
  status: IndicatorStatus;
  value: TValue | null;
  secondaryValue?: number | null;
  limits: string[];
}

export function computeAverageTicket(params: {
  netSalesCents: number | null;
  orderCount: number | null;
  salesProvenance?: string;
  coveragePercent?: number;
}): EconomicIndicator<number> {
  const formula = "netSalesCents / orderCount";
  const base = "Venta neta del período / órdenes pagadas";
  const unit = "MXN_CENTS_PER_ORDER";
  const provenance = params.salesProvenance ?? "UNKNOWN";
  const coveragePercent = params.coveragePercent ?? 0;

  if (params.netSalesCents === null || params.orderCount === null) {
    return {
      code: "TICKET",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      limits: ["Falta venta neta o conteo de órdenes; no se infiere ticket promedio."],
    };
  }
  if (params.netSalesCents < 0 || params.orderCount < 0) {
    return {
      code: "TICKET",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "INVALID_INPUT",
      value: null,
      limits: ["Entradas negativas no son válidas para ticket promedio."],
    };
  }
  if (params.orderCount === 0) {
    return {
      code: "TICKET",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      limits: ["orderCount = 0; división indefinida."],
    };
  }

  return {
    code: "TICKET",
    formula,
    base,
    unit,
    provenance,
    coveragePercent,
    status: "COMPUTED",
    value: Math.round(params.netSalesCents / params.orderCount),
    limits: coveragePercent < 100 ? [`Cobertura parcial (${coveragePercent}%).`] : [],
  };
}

export function computePrimeCost(params: {
  netSalesCents: number | null;
  foodCostCents: number | null;
  wasteCents: number | null;
  laborCostCents: number | null;
  provenance?: string;
  coveragePercent?: number;
}): EconomicIndicator<number> {
  const formula = "((foodCostCents + wasteCents + laborCostCents) / netSalesCents) * 100";
  const base = "Venta neta sin IVA";
  const unit = "PERCENT";
  const provenance = params.provenance ?? "UNKNOWN";
  const coveragePercent = params.coveragePercent ?? 0;

  if (
    params.netSalesCents === null ||
    params.foodCostCents === null ||
    params.wasteCents === null ||
    params.laborCostCents === null
  ) {
    return {
      code: "PRIME_COST",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      secondaryValue: null,
      limits: ["Faltan componentes de costo (alimentos, merma o nómina) o venta neta."],
    };
  }
  if (
    params.netSalesCents < 0 ||
    params.foodCostCents < 0 ||
    params.wasteCents < 0 ||
    params.laborCostCents < 0
  ) {
    return {
      code: "PRIME_COST",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "INVALID_INPUT",
      value: null,
      secondaryValue: null,
      limits: ["Los componentes de Prime Cost no pueden ser negativos."],
    };
  }
  if (params.netSalesCents === 0) {
    return {
      code: "PRIME_COST",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      secondaryValue: params.foodCostCents + params.wasteCents + params.laborCostCents,
      limits: ["netSalesCents = 0; porcentaje indefinido."],
    };
  }

  const primeCostCents = params.foodCostCents + params.wasteCents + params.laborCostCents;
  const pct = Math.round((primeCostCents / params.netSalesCents) * 10000) / 100;
  return {
    code: "PRIME_COST",
    formula,
    base,
    unit,
    provenance,
    coveragePercent,
    status: "COMPUTED",
    value: pct,
    secondaryValue: primeCostCents,
    limits: coveragePercent < 100 ? [`Cobertura parcial (${coveragePercent}%).`] : [],
  };
}

export function computeContributionMargin(params: {
  netSalesCents: number | null;
  variableCostsCents: number | null;
  commissionsCents: number | null;
  provenance?: string;
  coveragePercent?: number;
}): EconomicIndicator<number> {
  const formula = "netSalesCents - variableCostsCents - commissionsCents";
  const base = "Venta neta menos costos variables (insumos/merma) y comisiones de canal";
  const unit = "MXN_CENTS";
  const provenance = params.provenance ?? "UNKNOWN";
  const coveragePercent = params.coveragePercent ?? 0;

  if (
    params.netSalesCents === null ||
    params.variableCostsCents === null ||
    params.commissionsCents === null
  ) {
    return {
      code: "CONTRIBUTION",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      secondaryValue: null,
      limits: ["Faltan venta neta, costos variables o comisiones."],
    };
  }
  if (params.netSalesCents < 0 || params.variableCostsCents < 0 || params.commissionsCents < 0) {
    return {
      code: "CONTRIBUTION",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "INVALID_INPUT",
      value: null,
      secondaryValue: null,
      limits: ["Las entradas de margen de contribución no pueden ser negativas."],
    };
  }

  const contributionCents =
    params.netSalesCents - params.variableCostsCents - params.commissionsCents;
  const marginPct =
    params.netSalesCents > 0
      ? Math.round((contributionCents / params.netSalesCents) * 10000) / 100
      : null;

  return {
    code: "CONTRIBUTION",
    formula,
    base,
    unit,
    provenance,
    coveragePercent,
    status: "COMPUTED",
    value: contributionCents,
    secondaryValue: marginPct,
    limits: params.netSalesCents === 0 ? ["Porcentaje indefinido con ventas = 0."] : [],
  };
}

export interface UnitEconomicsValue {
  contributionPerOrderCents: number;
  breakEvenOrders: number | null;
}

export function computeUnitEconomics(params: {
  netSalesCents: number | null;
  orderCount: number | null;
  variableCostsCents: number | null;
  commissionsCents: number | null;
  fixedCostsCents: number | null;
  provenance?: string;
  coveragePercent?: number;
}): EconomicIndicator<UnitEconomicsValue> {
  const formula =
    "contributionPerOrder = (netSales - variableCosts - commissions) / orders; breakEvenOrders = ceil(fixedCosts / contributionPerOrder)";
  const base = "Por orden pagada del período";
  const unit = "MXN_CENTS_AND_ORDERS";
  const provenance = params.provenance ?? "UNKNOWN";
  const coveragePercent = params.coveragePercent ?? 0;

  if (
    params.netSalesCents === null ||
    params.orderCount === null ||
    params.variableCostsCents === null ||
    params.commissionsCents === null ||
    params.fixedCostsCents === null
  ) {
    return {
      code: "UNIT_ECONOMICS",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      limits: ["Faltan entradas requeridas para calcular unit economics."],
    };
  }
  if (
    params.netSalesCents < 0 ||
    params.orderCount < 0 ||
    params.variableCostsCents < 0 ||
    params.commissionsCents < 0 ||
    params.fixedCostsCents < 0
  ) {
    return {
      code: "UNIT_ECONOMICS",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "INVALID_INPUT",
      value: null,
      limits: ["Entradas negativas no permitidas en unit economics."],
    };
  }
  if (params.orderCount === 0) {
    return {
      code: "UNIT_ECONOMICS",
      formula,
      base,
      unit,
      provenance,
      coveragePercent,
      status: "MISSING_DATA",
      value: null,
      limits: ["orderCount = 0; contribución unitaria indefinida."],
    };
  }

  const contribution =
    params.netSalesCents - params.variableCostsCents - params.commissionsCents;
  const contributionPerOrderCents = Math.round(contribution / params.orderCount);
  const limits: string[] = [];
  let breakEvenOrders: number | null = null;
  if (contributionPerOrderCents <= 0) {
    limits.push("Contribución por orden <= 0: no existe punto de equilibrio positivo.");
  } else {
    breakEvenOrders = Math.ceil(params.fixedCostsCents / contributionPerOrderCents);
  }

  return {
    code: "UNIT_ECONOMICS",
    formula,
    base,
    unit,
    provenance,
    coveragePercent,
    status: "COMPUTED",
    value: { contributionPerOrderCents, breakEvenOrders },
    limits,
  };
}
