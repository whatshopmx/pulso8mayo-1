/**
 * QSR-11 — correcciones históricas trazables de transferencias (P0-01).
 *
 * Antes de 0186 el envío descontaba varios lotes pero la partida conservaba un
 * solo `batch_id`; la recepción creaba un único lote de destino. La evidencia
 * del reparto por lote sigue en el kardex (`inventory_movements`, salidas de
 * tipo TRANSFER), así que el desglose es reconstruible — pero sólo cuando esa
 * evidencia cuadra. Este módulo:
 *
 *  1. `buildTransferHistoryProposal` (dry-run) propone, por partida sin
 *     asignaciones, el reparto por lote con su valor, y clasifica cada renglón:
 *       - RECONSTRUCTIBLE: la evidencia persistida alcanza y cuadra.
 *       - REVIEW_REQUIRED: hay evidencia parcial o contradictoria; decisión humana.
 *       - NO_EVIDENCE: no hay con qué reconstruir; no se inventa lote ni costo.
 *     Los criterios son los del diagnóstico QSR-06 (`scripts/audits/qsr-data-diagnosis.ts`).
 *  2. `applyTransferHistoryCorrection` aplica únicamente las partidas aprobadas
 *     una por una, revalida la evidencia dentro de la transacción y exige que lo
 *     aprobado coincida con lo recalculado (plan viejo → STALE_PLAN).
 *
 * Invariantes:
 *  - El costo desconocido se conserva `null`; nunca se convierte en cero.
 *  - No se atribuye recepción por lote: `received_quantity` queda `null` porque
 *    el reparto recibido no está persistido. No se toca el lote de destino ni el
 *    saldo actual: la corrección sólo agrega la evidencia del envío.
 *  - Idempotente: si la partida ya tiene asignaciones no se escribe nada y se
 *    reporta `ALREADY_CORRECTED`.
 *  - Cada aplicación deja auditoría `AUD-02` con original, autor, motivo,
 *    referencia de respaldo y conciliación de valor, en la misma transacción.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import {
  branches,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryTransferAllocations,
  inventoryTransferItems,
  inventoryTransfers,
} from '@/lib/db/schema';
import { roleIsAtLeast } from '@/lib/permissions';
import { AuditService } from './audit-service';
import type { DbExecutor } from './fefo-allocator';

export const QSR11_PROTOCOL = 'QSR-11';
const EPS = 1e-4;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;
const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));

export type TransferEvidenceStatus = 'RECONSTRUCTIBLE' | 'REVIEW_REQUIRED' | 'NO_EVIDENCE';

export interface ProposedAllocation {
  sourceBatchId: string;
  quantity: number;
  allocationMethod: 'FEFO' | 'EXPLICIT';
  lotNumber: string | null;
  expirationDate: string | null;
  /** `null` = costo desconocido en el lote origen (no se inventa cero). */
  unitCostCents: number | null;
  /** `null` cuando el costo es desconocido: el valor no es conciliable. */
  valueCents: number | null;
}

export interface TransferHistoryProposalLine {
  transferId: string;
  transferNumber: string;
  transferStatus: string;
  fromBranchId: string;
  toBranchId: string;
  transferItemId: string;
  itemId: string;
  itemName: string | null;
  itemUnit: string | null;
  /** Lote principal heredado que conservó el lector anterior. */
  primaryBatchId: string | null;
  shippedQuantity: number;
  originQuantity: number;
  originBatches: number;
  destinationBatches: number;
  existingAllocations: number;
  status: TransferEvidenceStatus;
  motivos: string[];
  allocations: ProposedAllocation[];
  valueCents: number | null;
  unknownCostAllocations: number;
}

export interface TransferHistoryProposal {
  protocol: typeof QSR11_PROTOCOL;
  companyId: string;
  generatedAt: string;
  lines: TransferHistoryProposalLine[];
  summary: Record<TransferEvidenceStatus | 'ALREADY_CORRECTED', number> & { candidates: number };
  totals: { valueCents: number; unknownCostAllocations: number; reconstructibleValueCents: number };
}

export type TransferHistoryCorrectionErrorCode =
  | 'INVALID_INPUT'
  | 'INSUFFICIENT_ROLE'
  | 'BACKUP_REQUIRED'
  | 'LINE_NOT_FOUND'
  | 'SCOPE_MISMATCH'
  | 'REVIEW_REQUIRED'
  | 'NO_EVIDENCE'
  | 'STALE_PLAN';

export class TransferHistoryCorrectionError extends Error {
  constructor(
    readonly code: TransferHistoryCorrectionErrorCode,
    readonly httpStatus: number,
    message: string,
    readonly motivos: string[] = [],
  ) {
    super(message);
    this.name = 'TransferHistoryCorrectionError';
  }
}

export interface ApprovalAllocation {
  sourceBatchId: string;
  quantity: number;
}

export interface TransferHistoryApproval {
  transferItemId: string;
  /** Reparto exacto revisado en el dry-run; debe coincidir con lo recalculado. */
  allocations: ApprovalAllocation[];
}

export interface ApplyTransferHistoryInput {
  companyId: string;
  actorId: string;
  actorRole: string;
  reason: string;
  /** Snapshot/backup verificado del entorno antes de tocar datos. */
  backupReference: string;
  approvals: TransferHistoryApproval[];
}

export interface AppliedLine {
  transferItemId: string;
  transferId: string;
  status: 'APPLIED' | 'ALREADY_CORRECTED';
  allocations: number;
  valueCents: number | null;
  unknownCostAllocations: number;
}

export interface ApplyTransferHistoryResult {
  protocol: typeof QSR11_PROTOCOL;
  companyId: string;
  applied: AppliedLine[];
  totals: { applied: number; alreadyCorrected: number; valueCents: number; unknownCostAllocations: number };
}

interface LineEvidenceInput {
  shippedQuantity: number;
  originMovements: Array<{ batchId: string | null; quantity: number }>;
  batches: Map<string, { lotNumber: string | null; expirationDate: Date | null; unitCostCents: number | null }>;
  destinationBatches: number;
  primaryBatchId: string | null;
  existingAllocations: number;
}

/**
 * Clasifica la partida con los criterios del diagnóstico QSR-06 y construye el
 * reparto propuesto cuando la evidencia alcanza. Puro: no consulta ni escribe.
 */
export function buildLineEvidence(input: LineEvidenceInput): {
  status: TransferEvidenceStatus;
  motivos: string[];
  allocations: ProposedAllocation[];
  valueCents: number | null;
  unknownCostAllocations: number;
} {
  const motivos: string[] = [];
  const present = input.originMovements.filter(mov => mov.quantity > 0);
  const originQuantity = round4(present.reduce((sum, mov) => sum + mov.quantity, 0));
  const originBatches = new Set(present.map(mov => mov.batchId)).size;
  const sinLote = present.filter(mov => !mov.batchId || !input.batches.has(mov.batchId));

  if (input.existingAllocations > 0) {
    return { status: 'REVIEW_REQUIRED', motivos: ['La partida ya tiene asignaciones registradas: no se recalcula.'], allocations: [], valueCents: null, unknownCostAllocations: 0 };
  }
  if (present.length === 0) {
    return { status: 'NO_EVIDENCE', motivos: ['Sin movimientos de salida de esta partida: no hay reparto que reconstruir.'], allocations: [], valueCents: null, unknownCostAllocations: 0 };
  }
  if (sinLote.length > 0) {
    return { status: 'NO_EVIDENCE', motivos: ['El lote de origen ya no existe: no hay caducidad ni costo que copiar.'], allocations: [], valueCents: null, unknownCostAllocations: 0 };
  }
  if (Math.abs(originQuantity - input.shippedQuantity) > EPS) {
    return { status: 'REVIEW_REQUIRED', motivos: [`La salida registrada (${originQuantity}) no cuadra con lo enviado (${input.shippedQuantity}).`], allocations: [], valueCents: null, unknownCostAllocations: 0 };
  }
  if (input.destinationBatches === 0) {
    return { status: 'REVIEW_REQUIRED', motivos: ['No consta el alta de stock en destino.'], allocations: [], valueCents: null, unknownCostAllocations: 0 };
  }
  if (input.destinationBatches > 1) {
    return { status: 'REVIEW_REQUIRED', motivos: ['Hay varias altas en destino: no se pueden atribuir por lote.'], allocations: [], valueCents: null, unknownCostAllocations: 0 };
  }

  const method: ProposedAllocation['allocationMethod'] =
    input.primaryBatchId && originBatches === 1 && present[0].batchId === input.primaryBatchId ? 'EXPLICIT' : 'FEFO';

  const allocations: ProposedAllocation[] = present.map(mov => {
    const batch = input.batches.get(mov.batchId! )!;
    const quantity = round4(mov.quantity);
    return {
      sourceBatchId: mov.batchId!,
      quantity,
      allocationMethod: method,
      lotNumber: batch.lotNumber,
      expirationDate: batch.expirationDate ? batch.expirationDate.toISOString() : null,
      unitCostCents: batch.unitCostCents,
      valueCents: batch.unitCostCents === null ? null : Math.round(quantity * batch.unitCostCents),
    };
  }).sort((a, b) => (a.expirationDate ?? '').localeCompare(b.expirationDate ?? '') || a.sourceBatchId.localeCompare(b.sourceBatchId));

  const unknownCostAllocations = allocations.filter(alloc => alloc.unitCostCents === null).length;
  const valueCents = unknownCostAllocations > 0
    ? null
    : allocations.reduce((sum, alloc) => sum + (alloc.valueCents ?? 0), 0);

  if (unknownCostAllocations > 0) motivos.push('Algún lote de origen no tiene costo: el valor del traslado no es sustentable.');
  if (originBatches > 1) motivos.push(`La salida se repartió en ${originBatches} lotes y el destino quedó en un solo lote.`);
  motivos.push('El lote de destino no se modifica: la corrección sólo agrega la evidencia del envío.');

  return {
    status: unknownCostAllocations > 0 ? 'REVIEW_REQUIRED' : 'RECONSTRUCTIBLE',
    motivos,
    allocations,
    valueCents,
    unknownCostAllocations,
  };
}

interface RawLine {
  transferId: string;
  transferNumber: string;
  transferStatus: string;
  fromBranchId: string;
  toBranchId: string;
  transferItemId: string;
  itemId: string;
  itemName: string | null;
  itemUnit: string | null;
  primaryBatchId: string | null;
  shippedQuantity: string | number | null;
}

async function loadCandidates(companyId: string): Promise<{ branchCount: number; transfers: Array<{
  id: string; transferNumber: string; status: string; fromBranchId: string; toBranchId: string;
}>; lines: RawLine[] }> {
  const branchRows = await db.select({ id: branches.id })
    .from(branches)
    .where(eq(branches.companyId, companyId));
  const branchIds = branchRows.map(row => row.id);
  if (branchIds.length === 0) return { branchCount: 0, transfers: [], lines: [] };

  const transfers = await db.select({
    id: inventoryTransfers.id,
    transferNumber: inventoryTransfers.transferNumber,
    status: inventoryTransfers.status,
    fromBranchId: inventoryTransfers.fromBranchId,
    toBranchId: inventoryTransfers.toBranchId,
  }).from(inventoryTransfers).where(and(
    inArray(inventoryTransfers.status, ['IN_TRANSIT', 'COMPLETED']),
    inArray(inventoryTransfers.fromBranchId, branchIds),
    inArray(inventoryTransfers.toBranchId, branchIds),
  ));
  if (transfers.length === 0) return { branchCount: branchIds.length, transfers, lines: [] };

  const transferById = new Map(transfers.map(row => [row.id, row]));
  const rows = await db.select({
    id: inventoryTransferItems.id,
    transferId: inventoryTransferItems.transferId,
    itemId: inventoryTransferItems.itemId,
    primaryBatchId: inventoryTransferItems.batchId,
    shippedQuantity: inventoryTransferItems.shippedQuantity,
    itemName: inventoryItems.name,
    itemUnit: inventoryItems.unit,
  })
    .from(inventoryTransferItems)
    .innerJoin(inventoryTransfers, eq(inventoryTransfers.id, inventoryTransferItems.transferId))
    .leftJoin(inventoryItems, eq(inventoryItems.id, inventoryTransferItems.itemId))
    .where(inArray(inventoryTransferItems.transferId, transfers.map(row => row.id)));

  const lines: RawLine[] = [];
  for (const row of rows) {
    const transfer = transferById.get(row.transferId);
    if (!transfer) continue;
    lines.push({
      transferId: row.transferId,
      transferNumber: transfer.transferNumber,
      transferStatus: transfer.status,
      fromBranchId: transfer.fromBranchId,
      toBranchId: transfer.toBranchId,
      transferItemId: row.id,
      itemId: row.itemId,
      itemName: row.itemName ?? null,
      itemUnit: row.itemUnit ?? null,
      primaryBatchId: row.primaryBatchId,
      shippedQuantity: row.shippedQuantity,
    });
  }
  return { branchCount: branchIds.length, transfers, lines };
}

/**
 * Dry-run: propone el reparto reconstruible por partida. No escribe nada.
 */
export async function buildTransferHistoryProposal(
  companyId: string,
  options: { limit?: number; includeAlreadyCorrected?: boolean } = {},
): Promise<TransferHistoryProposal> {
  if (!UUID_RE.test(companyId)) {
    throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'companyId inválido.');
  }
  const limit = options.limit ?? 500;
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
    throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'limit debe ser un entero entre 1 y 5000.');
  }

  const loaded = await loadCandidates(companyId);
  if (loaded.branchCount === 0) {
    throw new TransferHistoryCorrectionError('SCOPE_MISMATCH', 403, 'La empresa no tiene sucursales registradas.');
  }
  const { lines: rawLines, transfers } = loaded;
  const transferIds = transfers.map(row => row.id);

  const movements = transferIds.length === 0 ? [] : await db.select({
    referenceId: inventoryMovements.referenceId,
    itemId: inventoryMovements.itemId,
    batchId: inventoryMovements.batchId,
    quantityChange: inventoryMovements.quantityChange,
  }).from(inventoryMovements).where(and(
    inArray(inventoryMovements.referenceId, transferIds),
    eq(inventoryMovements.type, 'TRANSFER'),
  ));

  const allocations = transferIds.length === 0 ? [] : await db.select({
    transferItemId: inventoryTransferAllocations.transferItemId,
  }).from(inventoryTransferAllocations).where(inArray(inventoryTransferAllocations.transferId, transferIds));
  const allocationCount = new Map<string, number>();
  for (const allocation of allocations) {
    allocationCount.set(allocation.transferItemId, (allocationCount.get(allocation.transferItemId) ?? 0) + 1);
  }

  const batchIds = [...new Set(movements.map(mov => mov.batchId).filter((id): id is string => Boolean(id)))];
  const batchRows = batchIds.length === 0 ? [] : await db.select({
    id: inventoryBatches.id,
    lotNumber: inventoryBatches.lotNumber,
    expirationDate: inventoryBatches.expirationDate,
    unitCost: inventoryBatches.unitCost,
  }).from(inventoryBatches).where(inArray(inventoryBatches.id, batchIds));
  const batches = new Map(batchRows.map(batch => [batch.id, {
    lotNumber: batch.lotNumber ?? null,
    expirationDate: batch.expirationDate ?? null,
    unitCostCents: batch.unitCost === null ? null : Math.round(Number(batch.unitCost)),
  }]));

  const proposalLines: TransferHistoryProposalLine[] = [];
  const summary = { RECONSTRUCTIBLE: 0, REVIEW_REQUIRED: 0, NO_EVIDENCE: 0, ALREADY_CORRECTED: 0, candidates: 0 };
  const totals = { valueCents: 0, unknownCostAllocations: 0, reconstructibleValueCents: 0 };

  for (const line of rawLines) {
    const shippedQuantity = round4(num(line.shippedQuantity));
    if (!(shippedQuantity > 0)) continue;
    summary.candidates += 1;

    const ownMovements = movements.filter(mov => mov.referenceId === line.transferId && mov.itemId === line.itemId);
    const originMovements = ownMovements
      .filter(mov => num(mov.quantityChange) < 0)
      .map(mov => ({ batchId: mov.batchId, quantity: Math.abs(round4(num(mov.quantityChange))) }));
    const destinationBatches = new Set(ownMovements
      .filter(mov => num(mov.quantityChange) > 0)
      .map(mov => mov.batchId ?? `sin-lote:${line.transferId}:${line.itemId}`)).size;

    const existing = allocationCount.get(line.transferItemId) ?? 0;
    const evidence = buildLineEvidence({
      shippedQuantity,
      originMovements,
      batches,
      destinationBatches,
      primaryBatchId: line.primaryBatchId,
      existingAllocations: existing,
    });

    if (existing > 0) summary.ALREADY_CORRECTED += 1;
    else summary[evidence.status] += 1;

    if (!options.includeAlreadyCorrected && existing > 0) continue;

    totals.valueCents += evidence.valueCents ?? 0;
    totals.unknownCostAllocations += evidence.unknownCostAllocations;
    if (evidence.status === 'RECONSTRUCTIBLE') totals.reconstructibleValueCents += evidence.valueCents ?? 0;

    proposalLines.push({
      transferId: line.transferId,
      transferNumber: line.transferNumber,
      transferStatus: line.transferStatus,
      fromBranchId: line.fromBranchId,
      toBranchId: line.toBranchId,
      transferItemId: line.transferItemId,
      itemId: line.itemId,
      itemName: line.itemName,
      itemUnit: line.itemUnit,
      primaryBatchId: line.primaryBatchId,
      shippedQuantity,
      originQuantity: round4(originMovements.reduce((sum, mov) => sum + mov.quantity, 0)),
      originBatches: new Set(originMovements.map(mov => mov.batchId)).size,
      destinationBatches,
      existingAllocations: existing,
      status: existing > 0 ? 'REVIEW_REQUIRED' : evidence.status,
      motivos: existing > 0 ? ['La partida ya tiene asignaciones registradas: no se recalcula.'] : evidence.motivos,
      allocations: evidence.allocations,
      valueCents: evidence.valueCents,
      unknownCostAllocations: evidence.unknownCostAllocations,
    });
  }

  return {
    protocol: QSR11_PROTOCOL,
    companyId,
    generatedAt: new Date().toISOString(),
    lines: proposalLines.slice(0, limit),
    summary,
    totals,
  };
}

/** Valida precondiciones del protocolo (sin acceso a la base). */
export function validateTransferHistoryCorrection(input: ApplyTransferHistoryInput): void {
  if (!UUID_RE.test(input.companyId)) {
    throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'companyId inválido.');
  }
  if (!input.actorId?.trim()) {
    throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'Se requiere identificar al autor de la corrección (actorId).');
  }
  if (!input.actorRole || !roleIsAtLeast(input.actorRole, 'ADMIN')) {
    throw new TransferHistoryCorrectionError('INSUFFICIENT_ROLE', 403,
      `Aplicar correcciones históricas QSR-11 requiere rol >= ADMIN (rol actual: ${input.actorRole || 'NINGUNO'}).`);
  }
  if (!(input.reason?.trim().length >= 10)) {
    throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'El motivo explícito debe tener al menos 10 caracteres.');
  }
  if (!(input.backupReference?.trim().length >= 6)) {
    throw new TransferHistoryCorrectionError('BACKUP_REQUIRED', 400,
      'QSR-11 exige referencia de respaldo verificado (backupReference, mínimo 6 caracteres).');
  }
  if (!Array.isArray(input.approvals) || input.approvals.length === 0) {
    throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'Se requiere al menos una partida aprobada explícitamente.');
  }
  const seen = new Set<string>();
  for (const approval of input.approvals) {
    if (!UUID_RE.test(approval.transferItemId)) {
      throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'transferItemId inválido en las aprobaciones.');
    }
    if (seen.has(approval.transferItemId)) {
      throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'Partida aprobada duplicada.');
    }
    seen.add(approval.transferItemId);
    if (!Array.isArray(approval.allocations) || approval.allocations.length === 0) {
      throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'Cada partida aprobada debe incluir el reparto revisado.');
    }
    for (const allocation of approval.allocations) {
      if (!UUID_RE.test(allocation.sourceBatchId)) {
        throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'sourceBatchId inválido en las aprobaciones.');
      }
      if (!(Number.isFinite(allocation.quantity) && allocation.quantity > 0)) {
        throw new TransferHistoryCorrectionError('INVALID_INPUT', 400, 'Las cantidades aprobadas deben ser positivas.');
      }
    }
  }
}

function assertApprovedMatches(
  approval: TransferHistoryApproval,
  current: { transferItemId: string; allocations: Array<{ sourceBatchId: string; quantity: number }> },
) {
  const approved = new Map(approval.allocations.map(alloc => [alloc.sourceBatchId, round4(alloc.quantity)]));
  const proposed = new Map(current.allocations.map(alloc => [alloc.sourceBatchId, alloc.quantity]));
  const sameShape = approved.size === proposed.size
    && [...approved.keys()].every(id => proposed.has(id) && Math.abs(approved.get(id)! - proposed.get(id)!) <= EPS);
  if (!sameShape) {
    throw new TransferHistoryCorrectionError('STALE_PLAN', 409,
      `El reparto aprobado de la partida ${current.transferItemId} no coincide con la evidencia actual; vuelve a ejecutar el dry-run.`);
  }
}

/**
 * Aplica las partidas aprobadas. Cada línea se revalida dentro de la
 * transacción; una línea ambigua o sin evidencia detiene todo el lote.
 */
export async function applyTransferHistoryCorrection(
  input: ApplyTransferHistoryInput,
): Promise<ApplyTransferHistoryResult> {
  validateTransferHistoryCorrection(input);

  return await db.transaction(async tx => {
    const applied: AppliedLine[] = [];

    for (const approval of input.approvals) {
      const locked = await tx.select({
        transferItemId: inventoryTransferItems.id,
        transferId: inventoryTransferItems.transferId,
        itemId: inventoryTransferItems.itemId,
        primaryBatchId: inventoryTransferItems.batchId,
        shippedQuantity: inventoryTransferItems.shippedQuantity,
        transferNumber: inventoryTransfers.transferNumber,
        transferStatus: inventoryTransfers.status,
        fromBranchId: inventoryTransfers.fromBranchId,
        toBranchId: inventoryTransfers.toBranchId,
      })
        .from(inventoryTransferItems)
        .innerJoin(inventoryTransfers, eq(inventoryTransfers.id, inventoryTransferItems.transferId))
        .where(eq(inventoryTransferItems.id, approval.transferItemId))
        .for('update');

      const line = locked[0];
      if (!line) {
        throw new TransferHistoryCorrectionError('LINE_NOT_FOUND', 404,
          `Partida inexistente: ${approval.transferItemId}.`);
      }

      const scope = await tx.select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.companyId, input.companyId), inArray(branches.id, [line.fromBranchId, line.toBranchId])));
      if (scope.length !== 2) {
        throw new TransferHistoryCorrectionError('SCOPE_MISMATCH', 403,
          `La transferencia ${line.transferNumber} no pertenece a la empresa autorizada.`);
      }

      const existing = await tx.select({ id: inventoryTransferAllocations.id })
        .from(inventoryTransferAllocations)
        .where(eq(inventoryTransferAllocations.transferItemId, line.transferItemId));
      if (existing.length > 0) {
        applied.push({
          transferItemId: line.transferItemId,
          transferId: line.transferId,
          status: 'ALREADY_CORRECTED',
          allocations: existing.length,
          valueCents: null,
          unknownCostAllocations: 0,
        });
        continue;
      }

      const movements = await tx.select({
        batchId: inventoryMovements.batchId,
        quantityChange: inventoryMovements.quantityChange,
      }).from(inventoryMovements).where(and(
        eq(inventoryMovements.referenceId, line.transferId),
        eq(inventoryMovements.itemId, line.itemId),
        eq(inventoryMovements.type, 'TRANSFER'),
      ));

      const originMovements = movements
        .filter(mov => num(mov.quantityChange) < 0)
        .map(mov => ({ batchId: mov.batchId, quantity: Math.abs(round4(num(mov.quantityChange))) }));
      const destinationBatches = new Set(movements
        .filter(mov => num(mov.quantityChange) > 0)
        .map(mov => mov.batchId ?? `sin-lote:${line.transferId}:${line.itemId}`)).size;

      const batchIds = [...new Set(originMovements.map(mov => mov.batchId).filter((id): id is string => Boolean(id)))];
      const batchRows = batchIds.length === 0 ? [] : await tx.select({
        id: inventoryBatches.id,
        lotNumber: inventoryBatches.lotNumber,
        expirationDate: inventoryBatches.expirationDate,
        unitCost: inventoryBatches.unitCost,
      }).from(inventoryBatches).where(inArray(inventoryBatches.id, batchIds));
      const batches = new Map(batchRows.map(batch => [batch.id, {
        lotNumber: batch.lotNumber ?? null,
        expirationDate: batch.expirationDate ?? null,
        unitCostCents: batch.unitCost === null ? null : Math.round(Number(batch.unitCost)),
      }]));

      const evidence = buildLineEvidence({
        shippedQuantity: round4(num(line.shippedQuantity)),
        originMovements,
        batches,
        destinationBatches,
        primaryBatchId: line.primaryBatchId,
        existingAllocations: 0,
      });

      if (evidence.status === 'NO_EVIDENCE') {
        throw new TransferHistoryCorrectionError('NO_EVIDENCE', 409,
          `La partida ${line.transferItemId} no se puede reconstruir; no se inventa lote ni costo.`, evidence.motivos);
      }
      if (evidence.status !== 'RECONSTRUCTIBLE') {
        throw new TransferHistoryCorrectionError('REVIEW_REQUIRED', 409,
          `La partida ${line.transferItemId} requiere revisión específica antes de aplicarse.`, evidence.motivos);
      }

      assertApprovedMatches(approval, {
        transferItemId: line.transferItemId,
        allocations: evidence.allocations,
      });

      await insertCorrection(tx, {
        companyId: input.companyId,
        actorId: input.actorId.trim(),
        reason: input.reason.trim(),
        backupReference: input.backupReference.trim(),
        line,
        evidence,
      });

      applied.push({
        transferItemId: line.transferItemId,
        transferId: line.transferId,
        status: 'APPLIED',
        allocations: evidence.allocations.length,
        valueCents: evidence.valueCents,
        unknownCostAllocations: evidence.unknownCostAllocations,
      });
    }

    const totals = applied.reduce((acc, line) => ({
      applied: acc.applied + (line.status === 'APPLIED' ? 1 : 0),
      alreadyCorrected: acc.alreadyCorrected + (line.status === 'ALREADY_CORRECTED' ? 1 : 0),
      valueCents: acc.valueCents + (line.valueCents ?? 0),
      unknownCostAllocations: acc.unknownCostAllocations + line.unknownCostAllocations,
    }), { applied: 0, alreadyCorrected: 0, valueCents: 0, unknownCostAllocations: 0 });

    return { protocol: QSR11_PROTOCOL, companyId: input.companyId, applied, totals };
  });
}

async function insertCorrection(
  tx: DbExecutor,
  data: {
    companyId: string;
    actorId: string;
    reason: string;
    backupReference: string;
    line: { transferItemId: string; transferId: string; itemId: string; primaryBatchId: string | null; transferNumber: string; transferStatus: string; fromBranchId: string };
    evidence: ReturnType<typeof buildLineEvidence>;
  },
) {
  const { line, evidence } = data;
  const rows = evidence.allocations.map(alloc => ({
    transferId: line.transferId,
    transferItemId: line.transferItemId,
    itemId: line.itemId,
    sourceBatchId: alloc.sourceBatchId,
    allocationMethod: alloc.allocationMethod,
    quantity: alloc.quantity.toFixed(4),
    lotNumber: alloc.lotNumber,
    expirationDate: alloc.expirationDate ? new Date(alloc.expirationDate) : null,
    unitCostCents: alloc.unitCostCents,
    // QSR-11 no atribuye la recepción por lote: ese dato no está persistido.
    receivedQuantity: null,
  }));

  await tx.insert(inventoryTransferAllocations).values(rows);

  const quantitySum = round4(rows.reduce((sum, row) => sum + Number(row.quantity), 0));

  await AuditService.logCriticalInventoryAction({
    companyId: data.companyId,
    branchId: line.fromBranchId,
    action: 'UPDATE',
    entityType: 'TRANSFER',
    entityId: line.transferId,
    oldValue: {
      transferItemId: line.transferItemId,
      status: line.transferStatus,
      primaryBatchId: line.primaryBatchId,
      allocations: [],
      note: 'Sin desglose por lote: defecto P0-01 previo a 0186.',
    },
    newValue: {
      transferItemId: line.transferItemId,
      allocations: rows.map(row => ({
        sourceBatchId: row.sourceBatchId,
        quantity: Number(row.quantity),
        unitCostCents: row.unitCostCents,
      })),
      quantitySum,
      valueCents: evidence.valueCents,
      unknownCostAllocations: evidence.unknownCostAllocations,
    },
    performedBy: data.actorId,
    reason: data.reason,
    metadata: {
      protocol: QSR11_PROTOCOL,
      transferNumber: line.transferNumber,
      backupReference: data.backupReference,
      evidence: evidence.motivos,
      valueReconciliation: {
        quantitySum,
        allocationValueCents: evidence.valueCents,
        unknownCostAllocations: evidence.unknownCostAllocations,
        receivedNotAttributed: true,
      },
    },
  }, tx);
}
