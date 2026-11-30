import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';

/**
 * QSR-09 — recepción por lote.
 *
 * El envío guarda una asignación por (partida, lote) con identidad y costo
 * (0186); la recepción debe construir el destino desde ese desglose: un lote de
 * destino por lote enviado, con su caducidad y su valor, y el faltante
 * atribuido al lote que lo perdió.
 *
 * La tabla se crea con el SQL real de las migraciones 0186 + 0187.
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
  // QSR-04: envío y recepción están contenidos por defecto. Aquí se habilitan
  // para probar el contrato de recepción por lote.
  vi.stubEnv('PULSO_INVENTORY_TRANSFER_TRACEABILITY', '1');
  for (const tabla of ['inventory_transfer_allocations', 'inventory_waste', 'inventory_movements',
    'inventory_batches', 'inventory_transfer_items', 'inventory_transfers', 'inventory_items', 'branches']) {
    await db.execute(sql.raw(`DELETE FROM "${tabla}"`));
  }
  await db.insert(branches).values([
    { id: ORIGEN, companyId: EMPRESA, name: 'Origen' },
    { id: DESTINO, companyId: EMPRESA, name: 'Destino' },
  ]);
  await db.insert(inventoryItems).values({ id: ARTICULO, companyId: EMPRESA, name: 'Harina', unit: 'KG', lastCost: 100 });
  await db.insert(inventoryTransfers).values({
    id: TRANSFERENCIA, transferNumber: 'TRF-QSR-09', fromBranchId: ORIGEN, toBranchId: DESTINO,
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

/** Dos lotes con caducidad y costo distintos: 0.5 + 1.5 = 2. */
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
const recibir = (items?: Array<{
  id: string;
  receivedQuantity?: number;
  allocations?: Array<{ id: string; receivedQuantity: number }>;
}>) => InventoryService.receiveTransfer(TRANSFERENCIA, EMPRESA, 'actor-destino', items);

async function asignacionesPorLote() {
  const filas = await db.select().from(inventoryTransferAllocations);
  return {
    temprano: filas.find(fila => fila.sourceBatchId === TEMPRANO)!,
    tardio: filas.find(fila => fila.sourceBatchId === TARDIO)!,
  };
}

async function lotesDestino() {
  const filas = await db.select().from(inventoryBatches).where(eq(inventoryBatches.branchId, DESTINO));
  return filas.sort((a, b) => String(a.lotNumber).localeCompare(String(b.lotNumber)));
}

describe('QSR-09: un lote de destino por lote enviado', () => {
  it('recepción completa conserva identidad, caducidad y valor de cada lote', async () => {
    await lotes();
    await enviar();
    await recibir();

    const destino = await lotesDestino();
    expect(destino.map(lote => ({
      numero: lote.lotNumber,
      cantidad: lote.currentQuantity,
      costo: lote.unitCost,
      vence: lote.expirationDate?.toISOString().slice(0, 10),
    }))).toEqual([
      { numero: 'LOTE-TARDIO', cantidad: '1.5000', costo: 200, vence: '2030-02-01' },
      { numero: 'LOTE-TEMPRANO', cantidad: '0.5000', costo: 100, vence: '2030-01-01' },
    ]);

    const { temprano, tardio } = await asignacionesPorLote();
    expect(temprano.receivedQuantity).toBe('0.5000');
    expect(tardio.receivedQuantity).toBe('1.5000');

    const [partida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, PARTIDA));
    expect(partida.receivedQuantity).toBe('2.0000');
  });

  it('la recepción parcial atribuye el faltante al lote que lo perdió', async () => {
    await lotes();
    await enviar();
    const { temprano, tardio } = await asignacionesPorLote();

    await recibir([{
      id: PARTIDA,
      allocations: [
        { id: temprano.id, receivedQuantity: 0.4 },
        { id: tardio.id, receivedQuantity: 1.5 },
      ],
    }]);

    const destino = await lotesDestino();
    expect(destino.map(lote => [lote.lotNumber, lote.currentQuantity])).toEqual([
      ['LOTE-TARDIO', '1.5000'],
      ['LOTE-TEMPRANO', '0.4000'],
    ]);

    const mermas = await db.select().from(inventoryWaste);
    expect(mermas).toHaveLength(1);
    expect(mermas[0]).toMatchObject({ batchId: TEMPRANO, quantity: '0.1000', costPerUnit: 100, totalLoss: 10 });

    const [partida] = await db.select().from(inventoryTransferItems).where(eq(inventoryTransferItems.id, PARTIDA));
    expect(partida.receivedQuantity).toBe('1.9000');
    const actualizadas = await asignacionesPorLote();
    expect(actualizadas.temprano.receivedQuantity).toBe('0.4000');
    expect(actualizadas.tardio.receivedQuantity).toBe('1.5000');
  });

  it('recibir cero de un lote no crea lote y deja toda su cantidad como merma', async () => {
    await lotes();
    await enviar();
    const { temprano, tardio } = await asignacionesPorLote();

    await recibir([{
      id: PARTIDA,
      allocations: [
        { id: temprano.id, receivedQuantity: 0 },
        { id: tardio.id, receivedQuantity: 1.25 },
      ],
    }]);

    const destino = await lotesDestino();
    expect(destino).toHaveLength(1);
    expect(destino[0]).toMatchObject({ lotNumber: 'LOTE-TARDIO', currentQuantity: '1.2500' });

    const mermas = (await db.select().from(inventoryWaste))
      .sort((a, b) => String(a.quantity).localeCompare(String(b.quantity)));
    expect(mermas.map(merma => [merma.batchId, merma.quantity, merma.totalLoss])).toEqual([
      [TARDIO, '0.2500', 50],
      [TEMPRANO, '0.5000', 50],
    ]);
  });

  it('el costo desconocido sigue siendo null en el lote de destino', async () => {
    await db.insert(inventoryBatches).values({
      id: TEMPRANO, itemId: ARTICULO, branchId: ORIGEN, lotNumber: 'SIN-COSTO',
      initialQuantity: '2.0000', currentQuantity: '2.0000', unitCost: null, status: 'AVAILABLE',
      expirationDate: new Date('2030-01-01'), receivedAt: new Date('2026-01-01'),
    });
    await enviar();
    await recibir();

    const [destino] = await lotesDestino();
    expect(destino).toMatchObject({ lotNumber: 'SIN-COSTO', currentQuantity: '2.0000', unitCost: null });
  });
});

describe('QSR-09: reglas explícitas, sin atribución inventada', () => {
  it('un total de partida con varias asignaciones y faltante se rechaza', async () => {
    await lotes();
    await enviar();

    await expect(recibir([{ id: PARTIDA, receivedQuantity: 1.5 }])).rejects.toMatchObject({ statusCode: 400 });
    expect(await lotesDestino()).toHaveLength(0);
    const [transferencia] = await db.select().from(inventoryTransfers);
    expect(transferencia.status).toBe('IN_TRANSIT');
  });

  it('el total igual a lo enviado recibe todos los lotes sin merma', async () => {
    await lotes();
    await enviar();
    await recibir([{ id: PARTIDA, receivedQuantity: 2 }]);

    expect(await lotesDestino()).toHaveLength(2);
    expect(await db.select().from(inventoryWaste)).toHaveLength(0);
  });

  it('un doble clic no duplica lotes, mermas ni movimientos', async () => {
    await lotes();
    await enviar();
    await recibir();

    await expect(recibir()).rejects.toMatchObject({ statusCode: 409 });
    expect(await lotesDestino()).toHaveLength(2);
    expect(await db.select().from(inventoryWaste)).toHaveLength(0);
    expect(await db.select().from(inventoryMovements)).toHaveLength(4);
  });

  it('rechaza una asignación que no es de esta transferencia', async () => {
    await lotes();
    await enviar();
    await expect(recibir([{
      id: PARTIDA,
      allocations: [{ id: id(999), receivedQuantity: 0.5 }],
    }])).rejects.toMatchObject({ statusCode: 400 });
    expect(await lotesDestino()).toHaveLength(0);
  });

  it('rechaza cantidad por lote mayor a la enviada de ese lote', async () => {
    await lotes();
    await enviar();
    const { temprano } = await asignacionesPorLote();
    await expect(recibir([{
      id: PARTIDA,
      allocations: [{ id: temprano.id, receivedQuantity: 0.75 }],
    }])).rejects.toMatchObject({ statusCode: 400 });
  });
});
