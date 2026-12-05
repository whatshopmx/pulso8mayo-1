import { db } from "@/lib/db";
import { unitConversions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export interface UnitConversionEdge {
  fromUnit: string;
  toUnit: string;
  factor: number;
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
 * Prioridad: (1) misma unidad -> 1, (2) tabla `unit_conversions` del tenant
 * (directa o inversa), (3) factores métricos/masa universales.
 * Si no hay conversión disponible devuelve `{ factor: 1, missingConversion: true }`.
 */
export function resolveUnitConversionFactor(
  fromUnit: string | null | undefined,
  toUnit: string | null | undefined,
  conversions: UnitConversionEdge[] = [],
): { factor: number; missingConversion: boolean } {
  const from = normalizeUnit(fromUnit);
  const to = normalizeUnit(toUnit);
  if (!from || !to || from === to) {
    return { factor: 1, missingConversion: false };
  }

  for (const edge of conversions) {
    const eFrom = normalizeUnit(edge.fromUnit);
    const eTo = normalizeUnit(edge.toUnit);
    if (eFrom === from && eTo === to && edge.factor > 0) {
      return { factor: edge.factor, missingConversion: false };
    }
    if (eFrom === to && eTo === from && edge.factor > 0) {
      return { factor: 1 / edge.factor, missingConversion: false };
    }
  }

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
  unitCostCents: number;
  lineYieldPercent?: number | null;
  itemYieldPercent?: number | null;
  conversions?: UnitConversionEdge[];
}): IngredientLineCostResult {
  const { factor, missingConversion } = resolveUnitConversionFactor(
    params.lineUnit,
    params.itemUnit,
    params.conversions,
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

export async function loadTenantUnitConversions(
  companyId: string,
  executor: Pick<typeof db, "select"> = db,
): Promise<UnitConversionEdge[]> {
  const rows = await executor
    .select({
      fromUnit: unitConversions.fromUnit,
      toUnit: unitConversions.toUnit,
      factor: unitConversions.factor,
    })
    .from(unitConversions)
    .where(eq(unitConversions.companyId, companyId));

  return rows
    .map((r) => ({
      fromUnit: r.fromUnit,
      toUnit: r.toUnit,
      factor: Number(r.factor),
    }))
    .filter((r) => Number.isFinite(r.factor) && r.factor > 0);
}
