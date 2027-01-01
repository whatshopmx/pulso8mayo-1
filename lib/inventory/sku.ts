/**
 * INV-CTL-01 — normalización del SKU de insumo.
 *
 * La unicidad por empresa se evalúa sobre `lower(btrim(sku))` (índice único
 * parcial en `inventory_items`). El helper recorta los extremos y convierte
 * vacío/sólo espacios en `null`, de modo que los ítems sin SKU nunca chocan
 * entre sí (Postgres no compara `NULL` en un índice único).
 */
export function normalizeSku(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Mensaje accionable para un SKU duplicado dentro de la misma empresa. */
export function duplicateSkuMessage(sku: string): string {
  return `Ya existe un producto con el SKU «${sku}» en esta empresa. Usa un SKU distinto o edita el producto existente.`;
}

/**
 * ¿Es una violación de unicidad de Postgres/Neon? (código 23505).
 * Recorre la cadena de `cause` porque Drizzle envuelve el error del driver.
 */
export function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (
      typeof current === "object" &&
      current !== null &&
      (current as { code?: unknown }).code === "23505"
    ) {
      return true;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
