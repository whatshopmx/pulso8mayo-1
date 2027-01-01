/**
 * INV-CTL-07 — Etiqueta QR de lote de recepción.
 *
 * El QR sólo contiene la ruta relativa al detalle autenticado del lote
 * (`/dashboard/inventory/lotes?batchId=<uuid>`): sin costos, proveedores ni
 * datos personales. El payload es puro y determinista para poder probarlo y
 * reutilizarlo tanto en la API como en la impresión PDF del cliente.
 */

export interface BatchLabelBatchInput {
  id: string;
  lotNumber?: string | null;
  expirationDate?: Date | string | null;
  receivedAt?: Date | string | null;
  initialQuantity?: string | number | null;
  currentQuantity?: string | number | null;
}

export interface BatchLabelItemInput {
  name?: string | null;
  sku?: string | null;
  unit?: string | null;
}

export interface BatchLabelBranchInput {
  name?: string | null;
}

export interface BatchLabelOptions {
  /** Cantidad a imprimir; por defecto la cantidad inicial recibida (o el saldo). */
  quantity?: string | number | null;
}

export interface BatchLabelPayload {
  batchId: string;
  /** Ruta relativa; nunca incluye origen, costos ni datos sensibles. */
  qrPayload: string;
  itemName: string;
  sku: string | null;
  lotNumber: string | null;
  lotNumberLabel: string;
  /** Fecha de caducidad `YYYY-MM-DD` o `null` si el lote no la capturó. */
  expirationDate: string | null;
  expirationLabel: string;
  /** Fecha/hora de recepción en ISO 8601 o `null`. */
  receivedAt: string | null;
  receivedAtLabel: string;
  branchName: string | null;
  quantity: number;
  unit: string;
  quantityLabel: string;
}

const ISO_DATE_PREFIX_RE = /^\d{4}-\d{2}-\d{2}/;

function parseDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    // JavaScript normaliza fechas imposibles (2027-02-30 -> 2027-03-02);
    // para etiquetas preferimos null antes que imprimir una fecha equivocada.
    if (ISO_DATE_PREFIX_RE.test(trimmed)) {
      const day = trimmed.slice(0, 10);
      const check = new Date(`${day}T00:00:00.000Z`);
      if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== day) {
        return null;
      }
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(value.getTime());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeDateOnly(value: Date | string | null | undefined): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (ISO_DATE_PREFIX_RE.test(trimmed)) {
      const candidate = trimmed.slice(0, 10);
      // Valida fechas imposibles como 2027-02-30.
      const check = new Date(`${candidate}T00:00:00.000Z`);
      if (!Number.isNaN(check.getTime()) && check.toISOString().slice(0, 10) === candidate) {
        return candidate;
      }
    }
  }
  const parsed = parseDate(value);
  return parsed ? parsed.toISOString().slice(0, 10) : null;
}

function normalizeDateTime(value: Date | string | null | undefined): string | null {
  const parsed = parseDate(value);
  return parsed ? parsed.toISOString() : null;
}

function normalizeText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeQuantity(value: string | number | null | undefined): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 10_000) / 10_000;
}

export function buildBatchLabelQrPayload(batchId: string): string {
  const id = typeof batchId === "string" ? batchId.trim() : "";
  if (!id) throw new Error("El lote es obligatorio para armar la etiqueta.");
  return `/dashboard/inventory/lotes?batchId=${encodeURIComponent(id)}`;
}

export function buildBatchLabelPayload(
  batch: BatchLabelBatchInput,
  item: BatchLabelItemInput,
  branch: BatchLabelBranchInput,
  options: BatchLabelOptions = {},
): BatchLabelPayload {
  const batchId = typeof batch?.id === "string" ? batch.id.trim() : "";
  if (!batchId) throw new Error("El lote es obligatorio para armar la etiqueta.");

  const qrPayload = buildBatchLabelQrPayload(batchId);
  const itemName = normalizeText(item?.name) ?? "Insumo";
  const sku = normalizeText(item?.sku);
  const lotNumber = normalizeText(batch?.lotNumber);
  const expirationDate = normalizeDateOnly(batch?.expirationDate);
  const receivedAt = normalizeDateTime(batch?.receivedAt);
  const receivedAtLabel = receivedAt ? receivedAt.slice(0, 10) : "Sin fecha";
  const branchName = normalizeText(branch?.name);
  const unit = normalizeText(item?.unit) ?? "UNIT";

  const initialQuantity =
    batch?.initialQuantity !== undefined && batch?.initialQuantity !== null
      ? Number(batch.initialQuantity)
      : Number.NaN;
  const quantitySource =
    options.quantity !== undefined && options.quantity !== null
      ? options.quantity
      : Number.isFinite(initialQuantity) && initialQuantity > 0
        ? batch?.initialQuantity
        : batch?.currentQuantity;
  const quantity = normalizeQuantity(quantitySource);

  return {
    batchId,
    qrPayload,
    itemName,
    sku,
    lotNumber,
    lotNumberLabel: lotNumber ?? "Sin lote",
    expirationDate,
    expirationLabel: expirationDate ?? "Sin caducidad",
    receivedAt,
    receivedAtLabel,
    branchName,
    quantity,
    unit,
    quantityLabel: `${quantity} ${unit}`,
  };
}
