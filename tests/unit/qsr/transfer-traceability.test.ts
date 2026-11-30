import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';

/**
 * QSR-08 — el envío guarda el desglose por lote (P0-01).
 *
 * Antes, `shipTransfer` descontaba 0.5 + 1.5 de dos lotes y la partida se
 * quedaba sólo con el `batch_id` del mayor; la recepción creaba un único lote
 * con su caducidad y sin costo. Ahora cada asignación queda persistida con
 * cantidad, identidad y costo tal como estaban al enviar.
 *
 * La tabla se crea con el SQL real de la migración 0186, así que los CHECK, la
 * unicidad por (partida, lote) y las claves foráneas son los de producción.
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
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryTransferAllocations,
  inventoryTransferItems,
  inventoryTransfers,
  inventoryWaste,
} from '@/lib/db/schema';
import { InventoryService } from '@/lib/services/inventory-service';

const MIGRACIONES = [
  '../../../drizzle/0186_inv07_transfer_allocations.sql',
  '../../../drizzle/0187_inv08_transfer_allocation_receipts.sql',
].map(ruta => readFileSync(fileURLToPath(new URL(ruta, import.meta.url)), 'utf8'));

const EMPRESA = 'aaaaaaaa-0000-4000-8000-000000000001';
const ORIGEN = 'aaaaaaaa-0000-4000-8000-000000000011';
const DESTINO = 'aaaaaaaa-0000-4000-8000-000000000012';
const ARTICULO = 'aaaaaaaa-0000-4000-8000-000000000021';
const TRANSFERENCIA = 'aaaaaaaa-0000-4000-8000-000000000031';
const PARTIDA = 'aaaaaaaa-0000-4000-8000-000000000041';
const TEMPRANO = 'aaaaaaaa-0000-4000-8000-000000000101';
const TARDIO = 'aaaaaaaa-0000-4000-8000-000000000102';
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

const TABLAS = [branches, inventoryItems, inventoryBatches, inventoryTransfers,
  inventoryTransferItems, inventoryMovements, inventoryWaste] as const;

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
  for (const migracion of MIGRACIONES) await state.exec(migracion);
}, 60_000);

afterAll(() => state.close());

beforeEach(async () => {
  // QSR-04 mantiene contenido el envío hasta cerrar esta corrección; aquí se
  // habilita de forma explícita para probar la trazabilidad.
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
  await db.insert(inventoryTransfers).values({
    id: TRANSFERENCIA, transferNumber: 'TRF-QSR-08', fromBranchId: ORIGEN, toBranchId: DESTINO,
    status: 'APPROVED', requestedBy: 'actor-origen',
  });
  await db.insert(inventoryTransferItems).values({
    id: PARTIDA, transferId: TRANSFERENCIA, itemId: ARTICULO,
    requestedQuantity: '2.0000', approvedQuantity: '2.0000',
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function lotes() {
  await db.insert(inventoryBatches).values([
    { id: TEMPRANO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'LOTE-TEMPRANO',
      initialQuantity: '0.5000', currentQuantity: '0.5000', unitCost: 100, status: 'AVAILABLE',
      expirationDate: new Date('2030-01-01'), receivedAt: new Date('2026-01-01') },
    { id: TARDIO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'LOTE-TARDIO',
      initialQuantity: '1.5000', currentQuantity: '1.5000', unitCost: 200, status: 'AVAILABLE',
      expirationDate: new Date('2030-02-01'), receivedAt: new Date('2026-01-02') },
  ]);
}

const enviar = () => InventoryService.shipTransfer(TRANSFERENCIA, EMPRESA, 'actor-origen');

async function asignaciones() {
  return db.select().from(inventoryTransferAllocations).orderBy(inventoryTransferAllocations.lotNumber);
}

describe('QSR-08: el envío guarda cada asignación de lote', () => {
  it('envío FEFO de 0.5 + 1.5 registra ambas asignaciones con identidad y valor', async () => {
    await lotes();
    await enviar();

    const filas = await asignaciones();
    expect(filas).toHaveLength(2);
    expect(filas.map(fila => ({
      lote: fila.lotNumber,
      cantidad: fila.quantity,
      costo: fila.unitCostCents,
      vence: fila.expirationDate?.toISOString().slice(0, 10),
      metodo: fila.allocationMethod,
      partida: fila.transferItemId,
    }))).toEqual([
      { lote: 'LOTE-TARDIO', cantidad: '1.5000', costo: 200, vence: '2030-02-01', metodo: 'FEFO', partida: PARTIDA },
      { lote: 'LOTE-TEMPRANO', cantidad: '0.5000', costo: 100, vence: '2030-01-01', metodo: 'FEFO', partida: PARTIDA },
    ]);
  });

  it('la suma de asignaciones es la cantidad enviada y el kardex coincide', async () => {
    await lotes();
    await enviar();

    const [{ total }] = await db.select({ total: sql<string>`sum(${inventoryTransferAllocations.quantity})::text` })
      .from(inventoryTransferAllocations);
    expect(total).toBe('2.0000');

    const movimientos = await db.select().from(inventoryMovements).orderBy(inventoryMovements.batchId);
    expect(movimientos.map(m => [m.batchId, m.quantityChange])).toEqual([
      [TEMPRANO, '-0.5000'],
      [TARDIO, '-1.5000'],
    ]);

    const [partida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, PARTIDA));
    expect(partida.shippedQuantity).toBe('2.0000');
  });

  it('un lote explícito se registra como EXPLICIT y conserva su identidad', async () => {
    await lotes();
    // La partida pide sólo el lote tardío, cantidad parcial de 1.25.
    await db.update(inventoryTransferItems)
      .set({ approvedQuantity: '1.2500', batchId: TARDIO })
      .where(eq(inventoryTransferItems.id, PARTIDA));
    await enviar();

    const [fila] = await asignaciones();
    expect(fila).toMatchObject({
      sourceBatchId: TARDIO, allocationMethod: 'EXPLICIT', quantity: '1.2500',
      lotNumber: 'LOTE-TARDIO', unitCostCents: 200,
    });
  });

  it('la fotografía no cambia si el lote de origen se corrige después', async () => {
    await lotes();
    await enviar();
    await db.update(inventoryBatches)
      .set({ lotNumber: 'CORREGIDO', unitCost: 999, expirationDate: new Date('2031-12-31') })
      .where(eq(inventoryBatches.id, TEMPRANO));

    const temprano = (await asignaciones()).find(fila => fila.sourceBatchId === TEMPRANO);
    expect(temprano).toMatchObject({ lotNumber: 'LOTE-TEMPRANO', unitCostCents: 100 });
    expect(temprano?.expirationDate?.toISOString().slice(0, 10)).toBe('2030-01-01');
  });

  it('costo desconocido se guarda como NULL, no como cero', async () => {
    await db.insert(inventoryBatches).values({
      id: TEMPRANO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'SIN-COSTO',
      initialQuantity: '5.0000', currentQuantity: '5.0000', unitCost: null, status: 'AVAILABLE',
      expirationDate: new Date('2030-01-01'), receivedAt: new Date('2026-01-01'),
    });
    await enviar();
    const [fila] = await asignaciones();
    expect(fila.unitCostCents).toBeNull();
  });
});

describe('QSR-08: reintentos y faltantes no duplican ni inventan evidencia', () => {
  it('repetir el envío no duplica asignaciones ni descuenta dos veces', async () => {
    await lotes();
    await enviar();
    const antes = await asignaciones();

    await expect(enviar()).rejects.toMatchObject({ statusCode: 409 });

    expect(await asignaciones()).toEqual(antes);
    const [origen] = await db.select().from(inventoryBatches).where(eq(inventoryBatches.id, TARDIO));
    expect(origen.currentQuantity).toBe('0.0000');
  });

  it('un faltante de stock revierte todo: sin asignaciones y sin movimientos', async () => {
    await db.insert(inventoryBatches).values({
      id: TEMPRANO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'ESCASO',
      initialQuantity: '0.5000', currentQuantity: '0.5000', unitCost: 100, status: 'AVAILABLE',
      expirationDate: new Date('2030-01-01'), receivedAt: new Date('2026-01-01'),
    });

    await expect(enviar()).rejects.toMatchObject({ statusCode: 409 });

    expect(await asignaciones()).toHaveLength(0);
    expect(await db.select().from(inventoryMovements)).toHaveLength(0);
    const [lote] = await db.select().from(inventoryBatches).where(eq(inventoryBatches.id, TEMPRANO));
    expect(lote.currentQuantity).toBe('0.5000');
  });

  it('la base impide dos asignaciones del mismo lote en una partida', async () => {
    await lotes();
    await enviar();
    await expect(db.insert(inventoryTransferAllocations).values({
      transferId: TRANSFERENCIA, transferItemId: PARTIDA, itemId: ARTICULO,
      sourceBatchId: TEMPRANO, allocationMethod: 'FEFO', quantity: '0.5000',
    })).rejects.toMatchObject({ cause: { code: '23505' } });
  });

  it('la base rechaza cantidad cero o negativa y método desconocido', async () => {
    await lotes();
    await expect(db.insert(inventoryTransferAllocations).values({
      transferId: TRANSFERENCIA, transferItemId: PARTIDA, itemId: ARTICULO,
      sourceBatchId: id(199), allocationMethod: 'FEFO', quantity: '0.0000',
    })).rejects.toMatchObject({ cause: { code: '23514' } });
    await expect(db.insert(inventoryTransferAllocations).values({
      transferId: TRANSFERENCIA, transferItemId: PARTIDA, itemId: ARTICULO,
      sourceBatchId: id(199), allocationMethod: 'MANUAL', quantity: '1.0000',
    })).rejects.toMatchObject({ cause: { code: '23514' } });
  });
});
