import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq } from 'drizzle-orm';

/**
 * QSR-11 — corrección histórica trazable de transferencias (P0-01).
 *
 * Los envíos previos a 0186 no tienen desglose por lote, pero el kardex sí
 * guarda cada salida. Estas pruebas fijan el contrato de la corrección:
 *  - el dry-run propone sólo lo que la evidencia sostiene;
 *  - los casos ambiguos o sin evidencia se rechazan (no se inventa lote/costo);
 *  - aplicar dos veces no duplica y deja auditoría con original, autor, motivo
 *    y conciliación de valor;
 *  - un plan aprobado que ya no coincide con la evidencia se rechaza (STALE_PLAN).
 *
 * La tabla de asignaciones se crea con el SQL real de las migraciones 0186/0187.
 */

const state = vi.hoisted(() => {
  type Exec = (texto: string) => Promise<unknown>;
  return { close: async () => {}, exec: (async () => undefined) as Exec };
});
vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  state.exec = (texto: string) => client.exec(texto);
  return { db: drizzle(client) };
});

import { db } from '@/lib/db';
import {
  branches,
  inventoryAuditLog,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryTransferAllocations,
  inventoryTransferItems,
  inventoryTransfers,
} from '@/lib/db/schema';
import {
  applyTransferHistoryCorrection,
  buildTransferHistoryProposal,
  type TransferHistoryProposal,
} from '@/lib/services/transfer-history-correction';

const MIGRACIONES = [
  '../../../drizzle/0186_inv07_transfer_allocations.sql',
  '../../../drizzle/0187_inv08_transfer_allocation_receipts.sql',
].map(ruta => readFileSync(fileURLToPath(new URL(ruta, import.meta.url)), 'utf8'));

const EMPRESA = 'bbbbbbbb-0000-4000-8000-000000000001';
const OTRA_EMPRESA = 'bbbbbbbb-0000-4000-8000-000000000002';
const ORIGEN = 'bbbbbbbb-0000-4000-8000-000000000011';
const DESTINO = 'bbbbbbbb-0000-4000-8000-000000000012';
const AJENA = 'bbbbbbbb-0000-4000-8000-000000000013';
const ARTICULO = 'bbbbbbbb-0000-4000-8000-000000000021';
const OTRO_ARTICULO = 'bbbbbbbb-0000-4000-8000-000000000022';
const LEGACY = 'bbbbbbbb-0000-4000-8000-000000000031';
const SIN_EVIDENCIA = 'bbbbbbbb-0000-4000-8000-000000000032';
const PARTIDA = 'bbbbbbbb-0000-4000-8000-000000000041';
const PARTIDA_SIN_EVIDENCIA = 'bbbbbbbb-0000-4000-8000-000000000042';
const TEMPRANO = 'bbbbbbbb-0000-4000-8000-000000000101';
const TARDIO = 'bbbbbbbb-0000-4000-8000-000000000102';
const DESTINO_LOTE = 'bbbbbbbb-0000-4000-8000-000000000103';

const TABLAS = [branches, inventoryItems, inventoryBatches, inventoryTransfers,
  inventoryTransferItems, inventoryMovements, inventoryAuditLog] as const;

beforeAll(async () => {
  for (const table of TABLAS) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const type = column.getSQLType();
      const base = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar|date)/.test(type) ? type : 'text';
      return `"${column.name}" ${base}${column.name === 'id' ? ' DEFAULT gen_random_uuid() PRIMARY KEY' : ''}`;
    });
    await db.execute(`CREATE TABLE "${config.name}" (${columns.join(',')})`);
  }
  for (const migracion of MIGRACIONES) await state.exec(migracion);
}, 60_000);

afterAll(() => state.close());

const ORDEN_LIMPIEZA = ['inventory_transfer_allocations', 'inventory_audit_log', 'inventory_movements',
  'inventory_batches', 'inventory_transfer_items', 'inventory_transfers', 'inventory_items', 'branches'];

beforeEach(async () => {
  for (const tabla of ORDEN_LIMPIEZA) await db.execute(`DELETE FROM "${tabla}"`);
  await db.insert(branches).values([
    { id: ORIGEN, companyId: EMPRESA, name: 'Origen' },
    { id: DESTINO, companyId: EMPRESA, name: 'Destino' },
    { id: AJENA, companyId: OTRA_EMPRESA, name: 'Ajena' },
  ]);
  await db.insert(inventoryItems).values([
    { id: ARTICULO, companyId: EMPRESA, name: 'Harina', unit: 'KG', lastCost: 100 },
    { id: OTRO_ARTICULO, companyId: EMPRESA, name: 'Azúcar', unit: 'KG', lastCost: 50 },
  ]);
});

/** Envío histórico: dos lotes descontados, un solo lote de destino sin costo. */
async function legado(opciones: { costoTardio?: number | null } = {}) {
  await db.insert(inventoryBatches).values([
    { id: TEMPRANO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'LOTE-TEMPRANO',
      initialQuantity: '0.5000', currentQuantity: '0.0000', unitCost: 100, status: 'AVAILABLE',
      expirationDate: new Date('2030-01-01') },
    { id: TARDIO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'LOTE-TARDIO',
      initialQuantity: '1.5000', currentQuantity: '0.0000', unitCost: opciones.costoTardio === undefined ? 200 : opciones.costoTardio,
      status: 'AVAILABLE', expirationDate: new Date('2030-02-01') },
    { id: DESTINO_LOTE, itemId: ARTICULO, branchId: DESTINO, lotNumber: 'LOTE-TARDIO',
      initialQuantity: '2.0000', currentQuantity: '2.0000', unitCost: null, status: 'AVAILABLE',
      expirationDate: new Date('2030-02-01') },
  ]);
  await db.insert(inventoryTransfers).values([
    { id: LEGACY, transferNumber: 'TRF-LEGACY-1', fromBranchId: ORIGEN, toBranchId: DESTINO,
      status: 'COMPLETED', requestedBy: 'actor-origen', shippedBy: 'actor-origen', receivedBy: 'actor-destino',
      shippedAt: new Date('2026-10-01T10:00:00Z'), receivedAt: new Date('2026-10-01T18:00:00Z') },
    { id: SIN_EVIDENCIA, transferNumber: 'TRF-LEGACY-2', fromBranchId: ORIGEN, toBranchId: DESTINO,
      status: 'IN_TRANSIT', requestedBy: 'actor-origen', shippedBy: 'actor-origen',
      shippedAt: new Date('2026-10-02T10:00:00Z') },
  ]);
  await db.insert(inventoryTransferItems).values([
    { id: PARTIDA, transferId: LEGACY, itemId: ARTICULO, requestedQuantity: '2.0000',
      approvedQuantity: '2.0000', shippedQuantity: '2.0000', receivedQuantity: '2.0000', batchId: TARDIO },
    { id: PARTIDA_SIN_EVIDENCIA, transferId: SIN_EVIDENCIA, itemId: OTRO_ARTICULO,
      requestedQuantity: '3.0000', approvedQuantity: '3.0000', shippedQuantity: '3.0000' },
  ]);
  await db.insert(inventoryMovements).values([
    { branchId: ORIGEN, itemId: ARTICULO, batchId: TEMPRANO, type: 'TRANSFER',
      quantityChange: '-0.5000', referenceId: LEGACY, performedBy: 'actor-origen' },
    { branchId: ORIGEN, itemId: ARTICULO, batchId: TARDIO, type: 'TRANSFER',
      quantityChange: '-1.5000', referenceId: LEGACY, performedBy: 'actor-origen' },
    { branchId: DESTINO, itemId: ARTICULO, batchId: DESTINO_LOTE, type: 'TRANSFER',
      quantityChange: '2.0000', referenceId: LEGACY, performedBy: 'actor-destino' },
  ]);
}

const aprobacionValida = (proposal: TransferHistoryProposal) => {
  const line = proposal.lines.find(candidate => candidate.transferItemId === PARTIDA)!;
  return {
    companyId: EMPRESA,
    actorId: 'admin-1',
    actorRole: 'ADMIN',
    reason: 'Reconstruir el desglose por lote del envío histórico',
    backupReference: 'snapshot-2026-11-30-before',
    approvals: [{
      transferItemId: PARTIDA,
      allocations: line.allocations.map(alloc => ({ sourceBatchId: alloc.sourceBatchId, quantity: alloc.quantity })),
    }],
  };
};

describe('QSR-11: dry-run de reconstrucción', () => {
  it('propone el reparto por lote con valor conciliado y sin tocar el destino', async () => {
    await legado();

    const proposal = await buildTransferHistoryProposal(EMPRESA);
    const line = proposal.lines.find(candidate => candidate.transferItemId === PARTIDA)!;

    expect(line.status).toBe('RECONSTRUCTIBLE');
    expect(line.shippedQuantity).toBe(2);
    expect(line.originQuantity).toBe(2);
    expect(line.destinationBatches).toBe(1);
    expect(line.allocations.map(alloc => [alloc.lotNumber, alloc.quantity, alloc.unitCostCents, alloc.allocationMethod]))
      .toEqual([
        ['LOTE-TEMPRANO', 0.5, 100, 'FEFO'],
        ['LOTE-TARDIO', 1.5, 200, 'FEFO'],
      ]);
    expect(line.valueCents).toBe(350);
    expect(line.motivos.join(' ')).toContain('El lote de destino no se modifica');
    expect(proposal.totals).toMatchObject({ reconstructibleValueCents: 350, unknownCostAllocations: 0 });

    // Dry-run: nada se escribió.
    expect(await db.select().from(inventoryTransferAllocations)).toHaveLength(0);
  });

  it('clasifica sin evidencia cuando no hay movimientos de salida', async () => {
    await legado();
    await db.delete(inventoryMovements).where(eq(inventoryMovements.referenceId, SIN_EVIDENCIA));

    const proposal = await buildTransferHistoryProposal(EMPRESA);
    const line = proposal.lines.find(candidate => candidate.transferItemId === PARTIDA_SIN_EVIDENCIA)!;

    expect(line.status).toBe('NO_EVIDENCE');
    expect(line.allocations).toEqual([]);
    expect(line.valueCents).toBeNull();
    expect(proposal.summary.NO_EVIDENCE).toBe(1);
  });

  it('exige revisión cuando el lote de origen ya no existe', async () => {
    await legado();
    await db.delete(inventoryBatches).where(eq(inventoryBatches.id, TEMPRANO));

    const proposal = await buildTransferHistoryProposal(EMPRESA);
    const line = proposal.lines.find(candidate => candidate.transferItemId === PARTIDA)!;

    expect(line.status).toBe('NO_EVIDENCE');
    expect(line.allocations).toEqual([]);
    expect(line.motivos.join(' ')).toContain('lote de origen ya no existe');
  });

  it('no inventa valor cuando el costo del lote es desconocido', async () => {
    await legado({ costoTardio: null });

    const proposal = await buildTransferHistoryProposal(EMPRESA);
    const line = proposal.lines.find(candidate => candidate.transferItemId === PARTIDA)!;

    expect(line.status).toBe('REVIEW_REQUIRED');
    expect(line.valueCents).toBeNull();
    expect(line.unknownCostAllocations).toBe(1);
    expect(line.allocations.map(alloc => alloc.unitCostCents)).toContain(null);
  });
});

describe('QSR-11: aplicación', () => {
  it('aplica el reparto aprobado, deja auditoría y no atribuye recepción por lote', async () => {
    await legado();
    const proposal = await buildTransferHistoryProposal(EMPRESA);
    const result = await applyTransferHistoryCorrection(aprobacionValida(proposal));

    expect(result.totals).toMatchObject({ applied: 1, alreadyCorrected: 0, valueCents: 350 });
    const filas = await db.select().from(inventoryTransferAllocations);
    expect(filas).toHaveLength(2);
    expect(filas.map(fila => [fila.sourceBatchId, fila.quantity, fila.receivedQuantity]))
      .toEqual([[TEMPRANO, '0.5000', null], [TARDIO, '1.5000', null]]);

    const auditoria = await db.select().from(inventoryAuditLog);
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0]).toMatchObject({
      entityType: 'TRANSFER',
      action: 'UPDATE',
      entityId: LEGACY,
      performedBy: 'admin-1',
      reason: 'Reconstruir el desglose por lote del envío histórico',
    });
    expect((auditoria[0].oldValue as { allocations: unknown[] }).allocations).toEqual([]);
    expect((auditoria[0].newValue as { quantitySum: number }).quantitySum).toBe(2);
    const metadata = auditoria[0].metadata as Record<string, unknown>;
    expect(metadata.protocol).toBe('QSR-11');
    expect(metadata.backupReference).toBe('snapshot-2026-11-30-before');
    expect((metadata.valueReconciliation as { allocationValueCents: number }).allocationValueCents).toBe(350);
  });

  it('aplicar dos veces no duplica asignaciones ni auditoría', async () => {
    await legado();
    const proposal = await buildTransferHistoryProposal(EMPRESA);
    await applyTransferHistoryCorrection(aprobacionValida(proposal));

    const segunda = await applyTransferHistoryCorrection(aprobacionValida(proposal));
    expect(segunda.applied[0].status).toBe('ALREADY_CORRECTED');
    expect(segunda.totals.alreadyCorrected).toBe(1);
    expect(await db.select().from(inventoryTransferAllocations)).toHaveLength(2);
    expect(await db.select().from(inventoryAuditLog)).toHaveLength(1);
  });

  it('rechaza un plan aprobado que ya no coincide con la evidencia (STALE_PLAN)', async () => {
    await legado();
    const payload = aprobacionValida(await buildTransferHistoryProposal(EMPRESA));
    payload.approvals[0].allocations[0].quantity = 0.25;

    await expect(applyTransferHistoryCorrection(payload)).rejects.toMatchObject({ code: 'STALE_PLAN' });
    expect(await db.select().from(inventoryTransferAllocations)).toHaveLength(0);
    expect(await db.select().from(inventoryAuditLog)).toHaveLength(0);
  });

  it('rechaza partidas sin evidencia y no escribe nada', async () => {
    await legado();
    await db.delete(inventoryMovements).where(eq(inventoryMovements.referenceId, SIN_EVIDENCIA));

    await expect(applyTransferHistoryCorrection({
      companyId: EMPRESA,
      actorId: 'admin-1',
      actorRole: 'ADMIN',
      reason: 'Reconstruir el desglose por lote del envío histórico',
      backupReference: 'snapshot-2026-11-30-before',
      approvals: [{
        transferItemId: PARTIDA_SIN_EVIDENCIA,
        allocations: [{ sourceBatchId: TEMPRANO, quantity: 3 }],
      }],
    })).rejects.toMatchObject({ code: 'NO_EVIDENCE' });

    expect(await db.select().from(inventoryTransferAllocations)).toHaveLength(0);
  });

  it('rechaza partidas de otra empresa sin filtrar datos', async () => {
    await legado();
    const proposal = await buildTransferHistoryProposal(EMPRESA);
    const payload = aprobacionValida(proposal);
    payload.companyId = OTRA_EMPRESA;

    await expect(applyTransferHistoryCorrection(payload)).rejects.toMatchObject({ code: 'SCOPE_MISMATCH' });
    expect(await db.select().from(inventoryTransferAllocations)).toHaveLength(0);
  });

  it('exige rol ADMIN, motivo suficiente y respaldo', async () => {
    await legado();
    const payload = aprobacionValida(await buildTransferHistoryProposal(EMPRESA));

    await expect(applyTransferHistoryCorrection({ ...payload, actorRole: 'GERENTE' }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_ROLE' });
    await expect(applyTransferHistoryCorrection({ ...payload, reason: 'corto' }))
      .rejects.toMatchObject({ code: 'INVALID_INPUT' });
    await expect(applyTransferHistoryCorrection({ ...payload, backupReference: 'abc' }))
      .rejects.toMatchObject({ code: 'BACKUP_REQUIRED' });
    expect(await db.select().from(inventoryTransferAllocations)).toHaveLength(0);
  });
});
