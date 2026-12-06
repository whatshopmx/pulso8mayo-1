/** Presentación alternativa que convierte a la unidad base del producto (Task 11). */
export interface StockCountAlternateUnit {
  unit: string;
  /** Factor multiplicativo hacia la unidad base (ej. 1 CAJA = 12 KG => factorToBase = 12). */
  factorToBase: number;
}

/** Frozen at launch; the client may supply quantities, never replace this scope. */
export interface StockCountRow {
  itemId: string;
  batchId: string | null;
  name: string;
  sku: string;
  unit: string;
  lotNumber: string | null;
  expirationDate?: string | null;
  systemQuantity: number;
  /** QSR-INV-06 (Task 10): nombre de la ubicación física (shelf-to-sheet). */
  storageLocationName?: string | null;
  /** QSR-INV-06 (Task 11): presentaciones alternativas desde `unit_conversions`. */
  alternateUnits?: StockCountAlternateUnit[];
}

/**
 * Calcula la cantidad total en unidad base a partir de una cantidad suelta en
 * unidad base más cantidades capturadas en presentaciones alternativas
 * (ej. 2 CAJAS × 12 KG + 0.5 KG = 24.5000 KG).
 */
export function computeMultiUnitBaseTotal(
  baseQty: number,
  parts: Array<{ quantity: number; factorToBase: number }>,
): number {
  let total = Number.isFinite(baseQty) && baseQty > 0 ? baseQty : 0;
  for (const part of parts) {
    if (
      Number.isFinite(part.quantity) &&
      part.quantity > 0 &&
      Number.isFinite(part.factorToBase) &&
      part.factorToBase > 0
    ) {
      total += part.quantity * part.factorToBase;
    }
  }
  return Math.round(total * 10000) / 10000;
}

/**
 * Deriva presentaciones alternativas para una unidad base a partir de las
 * conversiones registradas del tenant (directas e inversas, sin duplicar).
 */
export function extractAlternateUnitsForBase(
  baseUnit: string,
  conversions: Array<{ fromUnit: string; toUnit: string; factor: number }>,
): StockCountAlternateUnit[] {
  const normBase = baseUnit.trim().toUpperCase();
  if (!normBase) return [];

  const byUnit = new Map<string, number>();
  for (const edge of conversions) {
    const from = edge.fromUnit.trim().toUpperCase();
    const to = edge.toUnit.trim().toUpperCase();
    if (!from || !to || from === to || !Number.isFinite(edge.factor) || edge.factor <= 0) continue;

    if (to === normBase && !byUnit.has(from)) {
      byUnit.set(from, Math.round(edge.factor * 1_000_000) / 1_000_000);
    } else if (from === normBase && !byUnit.has(to)) {
      byUnit.set(to, Math.round((1 / edge.factor) * 1_000_000) / 1_000_000);
    }
  }

  return [...byUnit.entries()]
    .map(([unit, factorToBase]) => ({ unit, factorToBase }))
    .sort((a, b) => b.factorToBase - a.factorToBase || a.unit.localeCompare(b.unit));
}

export interface StockCountValue {
  kind: 'stock_count';
  rows: (StockCountRow & { countedQuantity: number | null })[];
}

export const stockCountRowKey = (row: { itemId: string; batchId: string | null }) =>
  `${row.itemId}:${row.batchId ?? 'no-batch'}`;

export function readStockCount(raw: unknown): StockCountValue | null {
  try {
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return value?.kind === 'stock_count' && Array.isArray(value.rows) ? value : null;
  } catch {
    return null;
  }
}

export function normalizeStockCount(scope: StockCountRow[], raw: unknown, complete: boolean): StockCountValue {
  let parsed: { rows?: unknown };
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw as typeof parsed;
  } catch {
    throw new Error('El conteo tiene un formato inválido.');
  }
  if (!parsed || !Array.isArray(parsed.rows)) throw new Error('El conteo tiene un formato inválido.');
  const allowed = new Set(scope.map(stockCountRowKey));
  const quantities = new Map<string, number | null>();
  for (const row of parsed.rows) {
    if (!row || typeof row !== 'object' || typeof row.itemId !== 'string' ||
        !(row.batchId === null || typeof row.batchId === 'string')) throw new Error('Fila de conteo inválida.');
    const key = stockCountRowKey(row);
    if (!allowed.has(key) || quantities.has(key)) throw new Error('El producto o lote no pertenece al conteo, o está duplicado.');
    const value = row.countedQuantity;
    let qty: number | null = null;
    if (value !== null && value !== undefined && value !== '') {
      if (!(typeof value === 'number' || typeof value === 'string') || String(value).trim() === '') {
        throw new Error('Ingresa una cantidad numérica válida.');
      }
      qty = Number(value);
      if (!Number.isFinite(qty) || qty < 0 || qty >= 100000000) throw new Error('Ingresa una cantidad entre 0 y 99,999,999.9999.');
      qty = Math.round(qty * 10000) / 10000;
      if (qty >= 100000000) throw new Error('La cantidad supera el máximo permitido.');
    }
    quantities.set(key, qty);
  }
  const rows = scope.map(row => ({ ...row, countedQuantity: quantities.get(stockCountRowKey(row)) ?? null }));
  if (complete && (rows.length === 0 || rows.some(r => r.countedQuantity === null))) {
    throw new Error('Hay productos o lotes pendientes de contar. Captura 0 cuando no haya existencias.');
  }
  return { kind: 'stock_count', rows };
}

/** Reports remain per product; incomplete products are never interpreted as zero. */
export function stockCountTotals(count: StockCountValue) {
  const totals = new Map<string, { itemId: string; countedQuantity: number; systemQuantity: number; pending: boolean }>();
  for (const row of count.rows) {
    const total = totals.get(row.itemId) ?? { itemId: row.itemId, countedQuantity: 0, systemQuantity: 0, pending: false };
    total.countedQuantity += row.countedQuantity ?? 0;
    total.systemQuantity += row.systemQuantity;
    total.pending ||= row.countedQuantity === null;
    totals.set(row.itemId, total);
  }
  return [...totals.values()].filter(t => !t.pending).map(t => ({
    itemId: t.itemId,
    countedQuantity: Math.round(t.countedQuantity * 10000) / 10000,
    systemQuantity: Math.round(t.systemQuantity * 10000) / 10000,
  }));
}
