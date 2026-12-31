export interface SeedBatchFact {
  id: string;
  branchId: string;
  itemId: string;
  currentQuantity: string | number;
  expirationDate: Date | null;
}

export interface SeedItemCatalogFact {
  id: string;
  name: string;
  minLevel: number;
}

export interface DerivedSeedInventoryAlert {
  companyId: string;
  branchId: string;
  itemId: string;
  type: "OUT_OF_STOCK" | "LOW_STOCK" | "EXPIRED" | "EXPIRING_SOON";
  severity: "CRITICA" | "ALTA" | "MEDIA";
  status: "ACTIVE";
  currentStock: number;
  minLevel: number;
  batchId: string | undefined;
  detectedAt: Date;
  viewedAt: Date | null;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  notes: string;
}

const EXPIRING_SOON_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * SA-15 (AUD-08): Deriva alertas de inventario exclusivamente a partir de los
 * lotes reales sembrados (`inventory_batches`) y `minLevel` del catálogo.
 *
 * Garantiza que:
 * - Ninguna alerta activa contradice el stock real del panel.
 * - No existen valores aleatorios de `currentStock`.
 * - No se duplican alertas por `(branchId, itemId, type)`.
 */
export function deriveSeedInventoryAlerts(params: {
  companyId: string;
  batches: SeedBatchFact[];
  itemsById: Map<string, SeedItemCatalogFact>;
  now: Date;
}): DerivedSeedInventoryAlert[] {
  const { companyId, batches, itemsById, now } = params;
  const nowMs = now.getTime();
  const soonCutoffMs = nowMs + EXPIRING_SOON_WINDOW_MS;

  const grouped = new Map<string, SeedBatchFact[]>();
  for (const batch of batches) {
    const key = `${batch.branchId}:${batch.itemId}`;
    const list = grouped.get(key) ?? [];
    list.push(batch);
    grouped.set(key, list);
  }

  const alerts: DerivedSeedInventoryAlert[] = [];
  const seen = new Set<string>();

  const pushUnique = (alert: DerivedSeedInventoryAlert) => {
    const dedupeKey = `${alert.branchId}:${alert.itemId}:${alert.type}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    alerts.push(alert);
  };

  for (const groupBatches of grouped.values()) {
    const { branchId, itemId } = groupBatches[0];
    const item = itemsById.get(itemId);
    if (!item) continue;

    let usableStock = 0;
    let expiredBatch: SeedBatchFact | undefined;
    let expiringSoonBatch: SeedBatchFact | undefined;

    for (const batch of groupBatches) {
      const qty = Number(batch.currentQuantity);
      if (qty <= 0) continue;

      const expMs = batch.expirationDate ? batch.expirationDate.getTime() : null;
      if (expMs !== null && expMs < nowMs) {
        if (!expiredBatch) expiredBatch = batch;
        continue;
      }

      usableStock += qty;
      if (expMs !== null && expMs <= soonCutoffMs && !expiringSoonBatch) {
        expiringSoonBatch = batch;
      }
    }

    const roundedStock = Math.round(usableStock * 100) / 100;

    if (roundedStock <= 0) {
      pushUnique({
        companyId,
        branchId,
        itemId,
        type: "OUT_OF_STOCK",
        severity: "CRITICA",
        status: "ACTIVE",
        currentStock: 0,
        minLevel: item.minLevel,
        batchId: groupBatches[0]?.id,
        detectedAt: now,
        viewedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        notes: `${item.name} agotado en sucursal (0 / mín ${item.minLevel}).`,
      });
    } else if (roundedStock < item.minLevel) {
      pushUnique({
        companyId,
        branchId,
        itemId,
        type: "LOW_STOCK",
        severity: "ALTA",
        status: "ACTIVE",
        currentStock: roundedStock,
        minLevel: item.minLevel,
        batchId: groupBatches[0]?.id,
        detectedAt: now,
        viewedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        notes: `${item.name} por debajo del mínimo (${roundedStock} / mín ${item.minLevel}).`,
      });
    }

    if (expiredBatch) {
      pushUnique({
        companyId,
        branchId,
        itemId,
        type: "EXPIRED",
        severity: "CRITICA",
        status: "ACTIVE",
        currentStock: Number(expiredBatch.currentQuantity),
        minLevel: item.minLevel,
        batchId: expiredBatch.id,
        detectedAt: now,
        viewedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        notes: `Lote vencido de ${item.name} pendiente de retiro/merma.`,
      });
    } else if (expiringSoonBatch) {
      pushUnique({
        companyId,
        branchId,
        itemId,
        type: "EXPIRING_SOON",
        severity: "MEDIA",
        status: "ACTIVE",
        currentStock: Number(expiringSoonBatch.currentQuantity),
        minLevel: item.minLevel,
        batchId: expiringSoonBatch.id,
        detectedAt: now,
        viewedAt: null,
        resolvedAt: null,
        resolvedBy: null,
        notes: `Lote de ${item.name} próximo a vencer en menos de 72 horas.`,
      });
    }
  }

  return alerts;
}
