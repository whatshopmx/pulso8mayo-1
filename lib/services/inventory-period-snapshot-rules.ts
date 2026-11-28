/**
 * INV-04 — Reglas puras de congelación, versionado, cierre/reapertura y huella
 * para snapshots de costo y varianza de inventario por sucursal y período.
 *
 * Módulo sin acceso a DB: garantiza cálculo determinista, unidades explícitas,
 * trazabilidad de fuente de costo y validación de reglas de cierre/reapertura.
 */
import { createHash } from "node:crypto";
import { roleIsAtLeast } from "@/lib/permissions";
import type {
  FrozenInventorySnapshotLine,
  FrozenInventorySnapshotSources,
  InventorySnapshotCostSource,
  InventorySnapshotCostingMethod,
} from "@/lib/db/schema/inventory-period-snapshots";

export const INVENTORY_SNAPSHOT_REOPEN_MIN_ROLE = "ADMIN" as const;
export const INVENTORY_SNAPSHOT_CLOSE_MIN_ROLE = "GERENTE" as const;
export const INVENTORY_SNAPSHOT_MAX_DAYS = 366;

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const round4 = (n: number): number => Math.round((n + Number.EPSILON) * 10000) / 10000;

export interface PeriodWindowValidation {
  valid: boolean;
  periodStart: string;
  periodEnd: string;
  days: number;
  error?: string;
}

export function validateInventorySnapshotWindow(
  periodStart: string,
  periodEnd: string,
): PeriodWindowValidation {
  if (!ISO_DAY_RE.test(periodStart) || !ISO_DAY_RE.test(periodEnd)) {
    return {
      valid: false,
      periodStart,
      periodEnd,
      days: 0,
      error: "Las fechas del período deben tener formato YYYY-MM-DD.",
    };
  }
  const startMs = Date.parse(`${periodStart}T00:00:00Z`);
  const endMs = Date.parse(`${periodEnd}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return {
      valid: false,
      periodStart,
      periodEnd,
      days: 0,
      error: "Fechas de período inválidas.",
    };
  }
  if (startMs > endMs) {
    return {
      valid: false,
      periodStart,
      periodEnd,
      days: 0,
      error: "periodStart no puede ser posterior a periodEnd.",
    };
  }
  const days = Math.round((endMs - startMs) / 86_400_000) + 1;
  if (days > INVENTORY_SNAPSHOT_MAX_DAYS) {
    return {
      valid: false,
      periodStart,
      periodEnd,
      days,
      error: `El período no puede exceder ${INVENTORY_SNAPSHOT_MAX_DAYS} días.`,
    };
  }
  return { valid: true, periodStart, periodEnd, days };
}

export function validateInventorySnapshotReopen(params: {
  actorRole: string;
  reason?: string | null;
}): { ok: true; reason: string } | { ok: false; statusCode: 400 | 403; error: string } {
  if (!roleIsAtLeast(params.actorRole, INVENTORY_SNAPSHOT_REOPEN_MIN_ROLE)) {
    return {
      ok: false,
      statusCode: 403,
      error: `Reabrir un snapshot de inventario exige rol >= ${INVENTORY_SNAPSHOT_REOPEN_MIN_ROLE}.`,
    };
  }
  const trimmed = (params.reason ?? "").trim();
  if (trimmed.length < 10 || trimmed.length > 500) {
    return {
      ok: false,
      statusCode: 400,
      error: "El motivo de reapertura es obligatorio (10 a 500 caracteres).",
    };
  }
  return { ok: true, reason: trimmed };
}

export interface SnapshotMovementInput {
  id: string;
  itemId: string;
  type: "RECEIVING" | "USAGE" | "WASTE" | "ADJUSTMENT" | "TRANSFER" | "RETURN" | "TRANSFER_IN" | "TRANSFER_OUT";
  quantityChange: number;
  /** Valoración congelada del movimiento en centavos (FC-14), si existe. */
  frozenAmountCents?: number | null;
}

export interface SnapshotItemCatalogInput {
  id: string;
  sku: string | null;
  name: string;
  unit: string;
  lastCostCents: number | null;
  averageCostCents: number | null;
}

export interface ComputedInventoryPeriodSnapshot {
  costingMethod: InventorySnapshotCostingMethod;
  usageCostCents: number;
  wasteCostCents: number;
  adjustmentCostCents: number;
  receivingCostCents: number;
  varianceCostCents: number;
  wastePercentBps: number;
  usedCostFallback: boolean;
  sources: FrozenInventorySnapshotSources;
  itemLines: FrozenInventorySnapshotLine[];
  fingerprint: string;
}

function resolveCatalogUnitCost(
  item: SnapshotItemCatalogInput,
  method: InventorySnapshotCostingMethod,
): { unitCostCents: number; costSource: InventorySnapshotCostSource; usedFallback: boolean } {
  const avg = item.averageCostCents ?? 0;
  const last = item.lastCostCents ?? 0;
  if (method === "AVERAGE_COST") {
    if (avg > 0) return { unitCostCents: avg, costSource: "AVERAGE_COST", usedFallback: false };
    if (last > 0) return { unitCostCents: last, costSource: "LAST_COST", usedFallback: true };
    return { unitCostCents: 0, costSource: "UNCOSTED", usedFallback: false };
  }
  if (last > 0) return { unitCostCents: last, costSource: "LAST_COST", usedFallback: false };
  if (avg > 0) return { unitCostCents: avg, costSource: "AVERAGE_COST", usedFallback: true };
  return { unitCostCents: 0, costSource: "UNCOSTED", usedFallback: false };
}

/**
 * Calcula de forma pura y determinista las líneas congeladas, totales en centavos,
 * fuentes de procedencia y huella SHA-256 para un cierre de período de inventario.
 *
 * Convención de signos:
 * - `usageQty` / `usageCostCents`: magnitud positiva de consumo (`USAGE`).
 * - `wasteQty` / `wasteCostCents`: magnitud positiva de merma (`WASTE`).
 * - `receivingQty` / `receivingCostCents`: magnitud positiva de recepciones (`RECEIVING`).
 * - `adjustmentQty` / `adjustmentCostCents`: suma con signo de `ADJUSTMENT`
 *   (negativo = faltante de conteo; positivo = sobrante de conteo).
 * - `varianceCostCents`: `wasteCostCents - adjustmentCostCents` (pérdida total por
 *   merma + faltantes de conteo, donde un faltante negativo suma a la varianza de costo
 *   y un sobrante positivo la reduce).
 */
export function computeInventoryPeriodSnapshot(params: {
  costingMethod: InventorySnapshotCostingMethod;
  movements: SnapshotMovementInput[];
  itemsById: Map<string, SnapshotItemCatalogInput>;
  stockCountInstanceIds: string[];
}): ComputedInventoryPeriodSnapshot {
  const { costingMethod, movements, itemsById } = params;

  interface Acc {
    item: SnapshotItemCatalogInput;
    usageQty: number;
    usageCostCents: number;
    wasteQty: number;
    wasteCostCents: number;
    adjustmentQty: number;
    adjustmentCostCents: number;
    receivingQty: number;
    receivingCostCents: number;
    usedFrozen: boolean;
    usedCatalog: boolean;
    usedFallback: boolean;
    costSource: InventorySnapshotCostSource;
    unitCostCents: number;
  }

  const accByItem = new Map<string, Acc>();
  let usageMovementCount = 0;
  let wasteMovementCount = 0;
  let adjustmentMovementCount = 0;
  let receivingMovementCount = 0;
  let totalFrozenMoves = 0;
  let totalCatalogMoves = 0;

  for (const mv of movements) {
    if (
      mv.type !== "USAGE" &&
      mv.type !== "WASTE" &&
      mv.type !== "ADJUSTMENT" &&
      mv.type !== "RECEIVING"
    ) {
      continue;
    }
    const item = itemsById.get(mv.itemId);
    if (!item) continue;

    let acc = accByItem.get(mv.itemId);
    if (!acc) {
      const resolved = resolveCatalogUnitCost(item, costingMethod);
      acc = {
        item,
        usageQty: 0,
        usageCostCents: 0,
        wasteQty: 0,
        wasteCostCents: 0,
        adjustmentQty: 0,
        adjustmentCostCents: 0,
        receivingQty: 0,
        receivingCostCents: 0,
        usedFrozen: false,
        usedCatalog: false,
        usedFallback: resolved.usedFallback,
        costSource: resolved.costSource,
        unitCostCents: resolved.unitCostCents,
      };
      accByItem.set(mv.itemId, acc);
    }

    const hasFrozen = typeof mv.frozenAmountCents === "number" && Number.isFinite(mv.frozenAmountCents);
    if (hasFrozen) {
      acc.usedFrozen = true;
      totalFrozenMoves++;
    } else {
      acc.usedCatalog = true;
      totalCatalogMoves++;
    }

    const absQty = Math.abs(mv.quantityChange);
    const computeAbsCost = () =>
      hasFrozen ? Math.abs(Math.round(mv.frozenAmountCents!)) : Math.round(absQty * acc!.unitCostCents);

    if (mv.type === "USAGE") {
      usageMovementCount++;
      const signedUsageQty = -mv.quantityChange;
      acc.usageQty += signedUsageQty;
      acc.usageCostCents += hasFrozen
        ? (mv.quantityChange <= 0 ? Math.abs(Math.round(mv.frozenAmountCents!)) : -Math.abs(Math.round(mv.frozenAmountCents!)))
        : Math.round(signedUsageQty * acc.unitCostCents);
    } else if (mv.type === "WASTE") {
      wasteMovementCount++;
      acc.wasteQty += absQty;
      acc.wasteCostCents += computeAbsCost();
    } else if (mv.type === "RECEIVING") {
      receivingMovementCount++;
      acc.receivingQty += absQty;
      acc.receivingCostCents += computeAbsCost();
    } else if (mv.type === "ADJUSTMENT") {
      adjustmentMovementCount++;
      acc.adjustmentQty += mv.quantityChange;
      const signedAdjCost = hasFrozen
        ? (mv.quantityChange >= 0 ? Math.abs(Math.round(mv.frozenAmountCents!)) : -Math.abs(Math.round(mv.frozenAmountCents!)))
        : Math.round(mv.quantityChange * acc.unitCostCents);
      acc.adjustmentCostCents += signedAdjCost;
    }
  }

  let usageCostCents = 0;
  let wasteCostCents = 0;
  let adjustmentCostCents = 0;
  let receivingCostCents = 0;
  let uncostedLineCount = 0;
  let usedCostFallback = false;

  const itemLines: FrozenInventorySnapshotLine[] = [...accByItem.values()]
    .sort((a, b) => a.item.id.localeCompare(b.item.id))
    .map((acc) => {
      const effectiveSource: InventorySnapshotCostSource =
        acc.usedFrozen && !acc.usedCatalog ? "FROZEN_VALUATION" : acc.costSource;
      if (effectiveSource === "UNCOSTED") uncostedLineCount++;
      if (acc.usedCatalog && acc.usedFallback) usedCostFallback = true;

      const lineUsageCost = Math.round(acc.usageCostCents);
      const lineWasteCost = Math.round(acc.wasteCostCents);
      const lineAdjCost = Math.round(acc.adjustmentCostCents);
      const lineRecCost = Math.round(acc.receivingCostCents);
      const varianceQty = round4(acc.wasteQty - acc.adjustmentQty);
      const varianceCostCents = lineWasteCost - lineAdjCost;

      usageCostCents += lineUsageCost;
      wasteCostCents += lineWasteCost;
      adjustmentCostCents += lineAdjCost;
      receivingCostCents += lineRecCost;

      return {
        itemId: acc.item.id,
        sku: acc.item.sku,
        name: acc.item.name,
        unit: acc.item.unit,
        unitCostCents: acc.unitCostCents,
        costSource: effectiveSource,
        usageQty: round4(acc.usageQty),
        usageCostCents: lineUsageCost,
        wasteQty: round4(acc.wasteQty),
        wasteCostCents: lineWasteCost,
        adjustmentQty: round4(acc.adjustmentQty),
        adjustmentCostCents: lineAdjCost,
        receivingQty: round4(acc.receivingQty),
        receivingCostCents: lineRecCost,
        varianceQty,
        varianceCostCents,
      };
    });

  const varianceCostCents = wasteCostCents - adjustmentCostCents;
  const totalOutflowCostCents = Math.max(0, usageCostCents) + Math.max(0, wasteCostCents);
  const wastePercentBps =
    totalOutflowCostCents > 0
      ? Math.round((Math.max(0, wasteCostCents) / totalOutflowCostCents) * 10_000)
      : 0;

  const costValuationSource: FrozenInventorySnapshotSources["costValuationSource"] =
    totalFrozenMoves > 0 && totalCatalogMoves > 0
      ? "MIXED"
      : totalFrozenMoves > 0
        ? "FROZEN_MOVEMENT_VALUATION"
        : totalCatalogMoves > 0
          ? "ITEM_CATALOG_AT_CLOSE"
          : "NONE";

  const stockCountInstanceIds = [...new Set(params.stockCountInstanceIds)].sort();

  const sources: FrozenInventorySnapshotSources = {
    movementCount:
      usageMovementCount + wasteMovementCount + adjustmentMovementCount + receivingMovementCount,
    usageMovementCount,
    wasteMovementCount,
    adjustmentMovementCount,
    receivingMovementCount,
    stockCountInstanceIds,
    costValuationSource,
    uncostedLineCount,
    usedCostFallback,
  };

  const fingerprint = computeInventorySnapshotFingerprint({
    costingMethod,
    usageCostCents,
    wasteCostCents,
    adjustmentCostCents,
    receivingCostCents,
    varianceCostCents,
    wastePercentBps,
    sources,
    itemLines,
  });

  return {
    costingMethod,
    usageCostCents,
    wasteCostCents,
    adjustmentCostCents,
    receivingCostCents,
    varianceCostCents,
    wastePercentBps,
    usedCostFallback,
    sources,
    itemLines,
    fingerprint,
  };
}

export function computeInventorySnapshotFingerprint(payload: {
  costingMethod: InventorySnapshotCostingMethod;
  usageCostCents: number;
  wasteCostCents: number;
  adjustmentCostCents: number;
  receivingCostCents: number;
  varianceCostCents: number;
  wastePercentBps: number;
  sources: FrozenInventorySnapshotSources;
  itemLines: FrozenInventorySnapshotLine[];
}): string {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
