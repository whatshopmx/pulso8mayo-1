/**
 * INV-CTL-02 — unidad de compra y consumo por insumo.
 *
 * `inventory_items.unit` sigue siendo la unidad base/consumo. La unidad de
 * compra (`purchase_unit`) y su factor (`purchase_unit_factor`, unidades base
 * por unidad de compra) son opcionales y viven juntas en el insumo. Si no hay
 * unidad de compra, el factor efectivo es 1.
 *
 * Funciones puras: sin acceso a base de datos.
 */

/** Normaliza una etiqueta de unidad para comparación (trim + mayúsculas). */
export function normalizeUnitLabel(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed.toUpperCase();
}

/** ¿Dos etiquetas de unidad son la misma sin distinguir mayúsculas/espacios? */
export function sameUnit(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const na = normalizeUnitLabel(a);
  const nb = normalizeUnitLabel(b);
  return na !== null && na === nb;
}

/** Factor efectivo de la unidad de compra a la unidad base (1 si no hay). */
export function effectivePurchaseUnitFactor(item: {
  purchaseUnit?: string | null;
  purchaseUnitFactor?: string | number | null;
}): number {
  if (!normalizeUnitLabel(item.purchaseUnit)) return 1;
  const factor = Number(item.purchaseUnitFactor);
  return Number.isFinite(factor) && factor > 0 ? factor : 1;
}

export type PurchaseUnitConfig = {
  purchaseUnit: string | null;
  purchaseUnitFactor: string | null;
};

export type PurchaseUnitParseResult =
  | ({ ok: true } & PurchaseUnitConfig)
  | { ok: false; error: string };

/**
 * Type guard explícito: la variante de éxito es una intersección y con
 * `strict: false` TypeScript no la discrimina de forma fiable con `!result.ok`.
 */
export function isPurchaseUnitConfigError(
  result: PurchaseUnitParseResult,
): result is { ok: false; error: string } {
  return result.ok === false;
}

/**
 * Valida y normaliza el par `purchaseUnit` / `purchaseUnitFactor`.
 *
 * Reglas: ambos nulos/vacíos → ambos `null`; si uno está presente el otro
 * también debe estarlo; el factor debe ser numérico y mayor que 0.
 */
export function parsePurchaseUnitConfig(
  purchaseUnit: string | null | undefined,
  purchaseUnitFactor: string | number | null | undefined,
): PurchaseUnitParseResult {
  const unit = typeof purchaseUnit === "string" ? purchaseUnit.trim() : "";
  const factorRaw =
    purchaseUnitFactor === null || purchaseUnitFactor === undefined
      ? ""
      : String(purchaseUnitFactor).trim();

  const hasUnit = unit.length > 0;
  const hasFactor = factorRaw.length > 0;

  if (!hasUnit && !hasFactor) {
    return { ok: true, purchaseUnit: null, purchaseUnitFactor: null };
  }
  if (!hasUnit || !hasFactor) {
    return {
      ok: false,
      error:
        "La unidad de compra y su factor deben capturarse juntos (ambos o ninguno).",
    };
  }

  const factorNum = Number(factorRaw);
  if (!Number.isFinite(factorNum) || factorNum <= 0) {
    return {
      ok: false,
      error: "El factor de unidad de compra debe ser un número mayor que 0.",
    };
  }
  if (factorNum >= 1_000_000) {
    return {
      ok: false,
      error: "El factor de unidad de compra excede el rango permitido.",
    };
  }

  return {
    ok: true,
    purchaseUnit: unit,
    purchaseUnitFactor: factorNum.toFixed(6),
  };
}

function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/** Devuelve la unidad base formateada o "unidades" si falta. */
export function formatUnitLabel(unit: string | null | undefined): string {
  const trimmed = typeof unit === "string" ? unit.trim() : "";
  return trimmed.length > 0 ? trimmed : "unidades";
}

/**
 * Resume la presentación de compra del insumo cuando tiene `purchaseUnit` y
 * `purchaseUnitFactor` válidos (p. ej. "CAJA (12 PIEZA)"). Devuelve `null` si
 * no tiene empaque de compra distinto a la unidad base.
 */
export function formatPurchasePackLabel(item: {
  unit?: string | null;
  purchaseUnit?: string | null;
  purchaseUnitFactor?: string | number | null;
}): string | null {
  const pUnit = typeof item.purchaseUnit === "string" ? item.purchaseUnit.trim() : "";
  if (!pUnit) return null;
  const factor = Number(item.purchaseUnitFactor);
  if (!Number.isFinite(factor) || factor <= 0) return null;
  const baseUnit = formatUnitLabel(item.unit);
  if (sameUnit(pUnit, baseUnit) && factor === 1) return null;
  return `${pUnit} (${formatCompactNumber(factor)} ${baseUnit})`;
}

/**
 * Convierte una cantidad expresada en unidad base a su equivalente en unidad
 * de compra para mostrarlo como referencia (p. ej. 24 PIEZA → "2 CAJA").
 */
export function formatPurchaseEquivalent(
  baseQty: number,
  item: {
    unit?: string | null;
    purchaseUnit?: string | null;
    purchaseUnitFactor?: string | number | null;
  },
): string | null {
  if (!Number.isFinite(baseQty) || baseQty <= 0) return null;
  const pUnit = typeof item.purchaseUnit === "string" ? item.purchaseUnit.trim() : "";
  if (!pUnit) return null;
  const factor = Number(item.purchaseUnitFactor);
  if (!Number.isFinite(factor) || factor <= 0) return null;
  if (sameUnit(pUnit, item.unit) && factor === 1) return null;
  return `${formatCompactNumber(baseQty / factor)} ${pUnit}`;
}
