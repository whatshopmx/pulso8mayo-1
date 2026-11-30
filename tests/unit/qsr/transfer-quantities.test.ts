import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';

/**
 * QSR-07 — cantidades decimales en transferencias, de punta a punta.
 *
 * P1-07: las partidas eran `integer` y la recepción exigía
 * `Number.isSafeInteger`, así que 1.5 kg no tenía recorrido. Ahora se comparte
 * `numeric(12,4)` con los lotes: la fracción viaja sin redondeo, la recepción
 * parcial conserva la merma y una precisión no admitida se rechaza en el
 * servicio en lugar de redondearse contra el inventario.
 */

const state = vi.hoisted(() => ({ close: async () => {} }));
vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client) };
});

import { db } from '@/lib/db';
import {
  branches,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryTransferAllocations,
  inventoryTransferItems,
  inventoryTransfers,
  inventoryWaste,
} from '@/lib/db/schema';
import { InventoryService } from '@/lib/services/inventory-service';
import { parseTransferQuantity } from '@/lib/inventory/transfer-quantity';

const EMPRESA = 'aaaaaaaa-0000-4000-8000-000000000001';
const ORIGEN = 'aaaaaaaa-0000-4000-8000-000000000011';
const DESTINO = 'aaaaaaaa-0000-4000-8000-000000000012';
const ARTICULO = 'aaaaaaaa-0000-4000-8000-000000000021';
const LOTE = 'aaaaaaaa-0000-4000-8000-000000000101';

const TABLAS = [branches, inventoryItems, inventoryBatches, inventoryTransfers,
  inventoryTransferItems, inventoryMovements, inventoryWaste, inventoryTransferAllocations] as const;

beforeAll(async () => {
  for (const table of TABLAS) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const type = column.getSQLType();
      const base = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar|date)/.test(type) ? type : 'text';
      return `"${column.name}" ${base}${column.name === 'id' ? ' DEFAULT gen_random_uuid() PRIMARY KEY' : ''}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`));
  }
}, 60_000);

afterAll(() => state.close());

beforeEach(async () => {
  // QSR-04 mantiene contenido el envío/recepción hasta QSR-08/09; aquí se
  // habilita de forma explícita para probar el contrato decimal.
  vi.stubEnv('PULSO_INVENTORY_TRANSFER_TRACEABILITY', '1');
  for (const tabla of ['inventory_transfer_allocations', 'inventory_waste', 'inventory_movements', 'inventory_batches',
    'inventory_transfer_items', 'inventory_transfers', 'inventory_items', 'branches']) {
    await db.execute(sql.raw(`DELETE FROM "${tabla}"`));
  }
  await db.insert(branches).values([
    { id: ORIGEN, companyId: EMPRESA, name: 'Origen' },
    { id: DESTINO, companyId: EMPRESA, name: 'Destino' },
  ]);
  await db.insert(inventoryItems).values({ id: ARTICULO, companyId: EMPRESA, name: 'Harina', unit: 'KG', lastCost: 100 });
  await db.insert(inventoryBatches).values({
    id: LOTE, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'HARINA-1',
    initialQuantity: '5.0000', currentQuantity: '5.0000', unitCost: 100,
    status: 'AVAILABLE', expirationDate: new Date('2030-01-01'), receivedAt: new Date('2026-01-01'),
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Crea, aprueba y envía una transferencia de la cantidad pedida. */
async function transferir(cantidad: number, aprobada = cantidad) {
  const { transfer, items } = await InventoryService.createTransfer({
    companyId: EMPRESA,
    fromBranchId: ORIGEN,
    toBranchId: DESTINO,
    requestedBy: 'actor-origen',
    items: [{ itemId: ARTICULO, requestedQuantity: cantidad }],
  });
  await InventoryService.approveTransfer(transfer.id, EMPRESA, 'actor-destino', [
    { id: items[0].id, approvedQuantity: aprobada },
  ]);
  await InventoryService.shipTransfer(transfer.id, EMPRESA, 'actor-origen');
  return { transfer, linea: items[0] };
}

describe('QSR-07: el validador de cantidades', () => {
  it('acepta fracciones de hasta 4 decimales y las canonicaliza', () => {
    expect(parseTransferQuantity(1.5, { field: 'q' })).toBe('1.5000');
    expect(parseTransferQuantity('0.3333', { field: 'q' })).toBe('0.3333');
    expect(parseTransferQuantity(99999999.9999, { field: 'q' })).toBe('99999999.9999');
  });

  it('rechaza negativos, cero no permitido, exceso de precisión y rango', () => {
    expect(() => parseTransferQuantity(-1, { field: 'q' })).toThrowError(/negativa/);
    expect(() => parseTransferQuantity(0, { field: 'q' })).toThrowError(/mayor a cero/);
    expect(parseTransferQuantity(0, { field: 'q', allowZero: true })).toBe('0.0000');
    expect(() => parseTransferQuantity(0.00005, { field: 'q' })).toThrowError(/4 decimales/);
    expect(() => parseTransferQuantity(100000000, { field: 'q' })).toThrowError(/máximo/);
    expect(() => parseTransferQuantity('abc', { field: 'q' })).toThrowError(/número/);
  });
});

describe('QSR-07: 1.5 kg de punta a punta sin redondeo', () => {
  it('persiste, envía y recibe la fracción exacta', async () => {
    const { linea } = await transferir(1.5);

    const [persistida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, linea.id));
    expect(persistida.requestedQuantity).toBe('1.5000');
    expect(persistida.approvedQuantity).toBe('1.5000');
    expect(persistida.shippedQuantity).toBe('1.5000');

    await InventoryService.receiveTransfer(
      (await db.select().from(inventoryTransfers))[0].id, EMPRESA, 'actor-destino',
      [{ id: linea.id, receivedQuantity: 1.5 }],
    );

    const [recibida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, linea.id));
    expect(recibida.receivedQuantity).toBe('1.5000');

    const destino = await db.select().from(inventoryBatches).where(eq(inventoryBatches.branchId, DESTINO));
    expect(destino).toHaveLength(1);
    expect(destino[0]).toMatchObject({ currentQuantity: '1.5000', initialQuantity: '1.5000' });

    const [origen] = await db.select().from(inventoryBatches).where(eq(inventoryBatches.id, LOTE));
    expect(origen.currentQuantity).toBe('3.5000');
  });

  it('la recepción parcial conserva la merma fraccionaria', async () => {
    const { transfer, linea } = await transferir(1.5);
    await InventoryService.receiveTransfer(transfer.id, EMPRESA, 'actor-destino', [
      { id: linea.id, receivedQuantity: 1.25 },
    ]);

    const [destino] = await db.select().from(inventoryBatches).where(eq(inventoryBatches.branchId, DESTINO));
    expect(destino.currentQuantity).toBe('1.2500');

    const [merma] = await db.select().from(inventoryWaste);
    expect(Number(merma.quantity)).toBeCloseTo(0.25, 4);

    const [recibida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, linea.id));
    expect(recibida.receivedQuantity).toBe('1.2500');
  });

  it('recibir cero deja todo como merma y no crea lote en destino', async () => {
    const { transfer, linea } = await transferir(1.5);
    await InventoryService.receiveTransfer(transfer.id, EMPRESA, 'actor-destino', [
      { id: linea.id, receivedQuantity: 0 },
    ]);

    expect(await db.select().from(inventoryBatches).where(eq(inventoryBatches.branchId, DESTINO))).toHaveLength(0);
    const [recibida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, linea.id));
    expect(recibida.receivedQuantity).toBe('0.0000');
  });
});

describe('QSR-07: lo que no se admite se rechaza, no se redondea', () => {
  it('el envío usa la cantidad aprobada fraccionaria, no la solicitada', async () => {
    const { linea } = await transferir(1.5, 1.25);
    const [persistida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, linea.id));
    expect(persistida.approvedQuantity).toBe('1.2500');
    expect(persistida.shippedQuantity).toBe('1.2500');
    const [origen] = await db.select().from(inventoryBatches).where(eq(inventoryBatches.id, LOTE));
    expect(origen.currentQuantity).toBe('3.7500');
  });

  it('rechaza una solicitud con más de 4 decimales o negativa', async () => {
    await expect(InventoryService.createTransfer({
      companyId: EMPRESA, fromBranchId: ORIGEN, toBranchId: DESTINO, requestedBy: 'actor-origen',
      items: [{ itemId: ARTICULO, requestedQuantity: 0.00005 }],
    })).rejects.toMatchObject({ statusCode: 400 });
    expect(await db.select().from(inventoryTransfers)).toHaveLength(0);

    await expect(InventoryService.createTransfer({
      companyId: EMPRESA, fromBranchId: ORIGEN, toBranchId: DESTINO, requestedBy: 'actor-origen',
      items: [{ itemId: ARTICULO, requestedQuantity: -2 }],
    })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rechaza una recepción con más decimales que la columna', async () => {
    const { transfer, linea } = await transferir(1.5);
    await expect(InventoryService.receiveTransfer(transfer.id, EMPRESA, 'actor-destino', [
      { id: linea.id, receivedQuantity: 1.234567 },
    ])).rejects.toMatchObject({ statusCode: 400 });
    // La transacción se revirtió: nada llegó a destino.
    expect(await db.select().from(inventoryBatches).where(eq(inventoryBatches.branchId, DESTINO))).toHaveLength(0);
  });

  it('rechaza recibir más de lo enviado', async () => {
    const { transfer, linea } = await transferir(1.5);
    await expect(InventoryService.receiveTransfer(transfer.id, EMPRESA, 'actor-destino', [
      { id: linea.id, receivedQuantity: 1.5001 },
    ])).rejects.toMatchObject({ statusCode: 400 });
  });
});
