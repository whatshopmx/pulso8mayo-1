export interface UnitConversionEdge {
  fromUnit: string;
  toUnit: string;
  factor: number;
  /** Presente sólo en equivalencias específicas de un insumo. */
  itemId?: string | null;
}

const UNIT_ALIASES: Record<string, string> = {
  GR: "G",
  GRS: "G",
  GRAMO: "G",
  GRAMOS: "G",
  KGS: "KG",
  KILO: "KG",
  KILOS: "KG",
  KILOGRAMO: "KG",
  KILOGRAMOS: "KG",
  LT: "L",
  LTS: "L",
  LITRO: "L",
  LITROS: "L",
  MLS: "ML",
  MILILITRO: "ML",
  MILILITROS: "ML",
  PZ: "UNIT",
  PZA: "UNIT",
  PZAS: "UNIT",
  PIEZA: "UNIT",
  PIEZAS: "UNIT",
  UND: "UNIT",
  UNIDAD: "UNIT",
  UNIDADES: "UNIT",
  LBS: "LB",
  LIBRA: "LB",
  LIBRAS: "LB",
  ONZA: "OZ",
  ONZAS: "OZ",
};

/** Conversiones físicas universales (de -> a: multiplicar por factor). */
const STANDARD_FACTORS: Record<string, Record<string, number>> = {
  G: { KG: 0.001, MG: 1000, OZ: 1 / 28.349523125, LB: 1 / 453.59237 },
  KG: { G: 1000, MG: 1_000_000, LB: 2.2046226218, OZ: 35.27396195 },
  MG: { G: 0.001, KG: 0.000001 },
  ML: { L: 0.001 },
  L: { ML: 1000 },
  LB: { KG: 0.45359237, G: 453.59237, OZ: 16 },
  OZ: { G: 28.349523125, KG: 0.028349523125, LB: 1 / 16 },
};

export function normalizeUnit(unit?: string | null): string {
  const raw = (unit ?? "").trim().toUpperCase();
  if (!raw) return "";
  return UNIT_ALIASES[raw] ?? raw;
}

/**
 * Resuelve el factor multiplicativo para convertir `fromUnit` a `toUnit`.
 * Prioridad: (1) misma unidad -> 1, (2) equivalencia específica del insumo
 * (cuando se pasa `itemId`, directa o inversa), (3) tabla `unit_conversions`
 * global del tenant (directa o inversa), (4) factores métricos/masa universales.
 * Si no hay conversión disponible devuelve `{ factor: 1, missingConversion: true }`.
 */
export function resolveUnitConversionFactor(
  fromUnit: string | null | undefined,
  toUnit: string | null | undefined,
  conversions: UnitConversionEdge[] = [],
  itemId?: string | null,
): { factor: number; missingConversion: boolean } {
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (!from || !to || from === to) {
    return { factor: 1, missingConversion: false };
  }

  const matchEdge = (edge: UnitConversionEdge): number | null => {
    if (!(edge.factor > 0)) return null;
    const eFrom = normalizeUnit(edge.fromUnit);
    const eTo = normalizeUnit(edge.toUnit);
    if (eFrom === from && eTo === to) return edge.factor;
    if (eFrom === to && eTo === from) return 1 / edge.factor;
    return null;
  };

  // (2) Equivalencias específicas del insumo ganan sobre las globales.
  if (itemId) {
    for (const edge of conversions) {
      if (edge.itemId !== itemId) continue;
      const factor = matchEdge(edge);
      if (factor !== null) return { factor, missingConversion: false };
    }
  }

  // (3) Conversiones globales del tenant (nunca equivalencias de otro insumo).
  for (const edge of conversions) {
    if (edge.itemId) continue;
    const factor = matchEdge(edge);
    if (factor !== null) return { factor, missingConversion: false };
  }

  // (4) Factores métricos/masa universales.
  const standard = STANDARD_FACTORS[from]?.[to];
  if (standard !== undefined) {
    return { factor: standard, missingConversion: false };
  }

  return { factor: 1, missingConversion: true };
}

/**
 * Rendimiento efectivo (1..100%). Si la línea de receta tiene un override
 * explícito (< 100), gana; si conserva el default 100 y el insumo tiene un
 * rendimiento propio (< 100), aplica el del insumo.
 */
export function resolveEffectiveYieldPercent(
  lineYieldPercent?: number | null,
  itemYieldPercent?: number | null,
): number {
  const validLine =
    typeof lineYieldPercent === "number" && lineYieldPercent > 0 && lineYieldPercent <= 100
      ? lineYieldPercent
      : null;
  const validItem =
    typeof itemYieldPercent === "number" && itemYieldPercent > 0 && itemYieldPercent <= 100
      ? itemYieldPercent
      : null;

  if (validLine !== null && validLine < 100) return validLine;
  if (validItem !== null && validItem < 100) return validItem;
  return validLine ?? validItem ?? 100;
}

export interface IngredientLineCostResult {
  convertedQty: number;
  grossQty: number;
  effectiveYieldPercent: number;
  lineTotalCents: number;
  missingConversion: boolean;
}

/**
 * Calcula la cantidad bruta (en unidad base del insumo, ajustada por merma de
 * preparación/rendimiento) y el costo en centavos de una línea de ingrediente.
 */
export function computeIngredientLineCost(params: {
  quantity: number;
  lineUnit?: string | null;
  itemUnit?: string | null;
  itemId?: string | null;
  unitCostCents: number;
  lineYieldPercent?: number | null;
  itemYieldPercent?: number | null;
  conversions?: UnitConversionEdge[];
}): IngredientLineCostResult {
  const { factor, missingConversion } = resolveUnitConversionFactor(
    params.lineUnit,
    params.itemUnit,
    params.conversions,
    params.itemId,
  );
  const effectiveYieldPercent = resolveEffectiveYieldPercent(
    params.lineYieldPercent,
    params.itemYieldPercent,
  );

  const convertedQty = params.quantity * factor;
  const grossQty = convertedQty / (effectiveYieldPercent / 100);
  const lineTotalCents = Math.round(grossQty * params.unitCostCents);

  return {
    convertedQty,
    grossQty,
    effectiveYieldPercent,
    lineTotalCents,
    missingConversion,
  };
}
