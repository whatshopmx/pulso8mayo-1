import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * QSR-06 — el diagnóstico histórico clasifica sin corregir y sin inventar.
 *
 * Se ejecuta sobre SQL real (PGlite) con las tablas mínimas del esquema. Las
 * consultas son SELECT dentro de una transacción de sólo lectura en producción;
 * aquí se comprueba la detección, la clasificación y que el reporte no escribe.
 */

const state = vi.hoisted(() => {
  type Query = (texto: string, parametros?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  return {
    close: async () => {},
    // Se sustituye por el cliente PGlite real en el mock de abajo.
    query: (async () => ({ rows: [] as Record<string, unknown>[] })) as Query,
  };
});
vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  // Las consultas del diagnóstico se ejecutan con parámetros, igual que en el
  // script: se usa el cliente real en lugar de interpolar literales.
  state.query = (texto: string, parametros?: unknown[]) =>
    client.query<Record<string, unknown>>(texto, parametros);
  return { db: drizzle(client) };
});

import { db } from '@/lib/db';
import {
  branches,
  cfdiRecibidos,
  dailySalesCuts,
  inventoryBatches,
  inventoryMovements,
  inventoryTransferItems,
  inventoryTransfers,
  operatingExpenses,
  payees,
  purchaseOrders,
  suppliers,
} from '@/lib/db/schema';
import {
  CFDI_FOREIGN_REFERENCE_SQL,
  SALES_CUT_PERIOD_SQL,
  TRANSFER_TRACEABILITY_SQL,
  buildDiagnosis,
  classifyCfdiRow,
  classifySalesCutRow,
  classifyTransferRow,
  parseDiagnosticArgs,
} from '../../../scripts/audits/qsr-data-diagnosis';

const EMPRESA_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const EMPRESA_B = 'bbbbbbbb-0000-4000-8000-000000000001';
const SUCURSAL_A1 = 'aaaaaaaa-0000-4000-8000-000000000011';
const SUCURSAL_A2 = 'aaaaaaaa-0000-4000-8000-000000000012';
const SUCURSAL_B1 = 'bbbbbbbb-0000-4000-8000-000000000011';
const ARTICULO_A = 'aaaaaaaa-0000-4000-8000-000000000021';
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;
const bid = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, '0')}`;

const TABLAS = [
  branches,
  inventoryTransfers,
  inventoryTransferItems,
  inventoryMovements,
  inventoryBatches,
  cfdiRecibidos,
  suppliers,
  payees,
  purchaseOrders,
  operatingExpenses,
  dailySalesCuts,
] as const;

beforeAll(async () => {
  for (const table of TABLAS) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const type = column.getSQLType();
      const base = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar|date)/.test(type) ? type : 'text';
      return `"${column.name}" ${base}${column.name === 'id' ? ' PRIMARY KEY' : ''}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`));
  }
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS companies (id uuid PRIMARY KEY)`));
  await db.execute(sql.raw(`INSERT INTO companies (id) VALUES ('${EMPRESA_A}'), ('${EMPRESA_B}')`));
}, 60_000);

afterAll(() => state.close());

async function limpiar() {
  for (const tabla of ['inventory_transfers', 'inventory_transfer_items', 'inventory_movements', 'inventory_batches',
    'cfdi_recibidos', 'suppliers', 'payees', 'purchase_orders', 'operating_expenses', 'daily_sales_cuts']) {
    await db.execute(sql.raw(`DELETE FROM "${tabla}"`));
  }
  await db.execute(sql.raw(`DELETE FROM branches`));
  await db.execute(sql.raw(
    `INSERT INTO branches (id, company_id) VALUES ('${SUCURSAL_A1}', '${EMPRESA_A}'), ('${SUCURSAL_A2}', '${EMPRESA_A}'), ('${SUCURSAL_B1}', '${EMPRESA_B}')`,
  ));
}

/** Transferencia con su partida, origen y (opcional) alta en destino. */
async function sembrarTransferencia(opciones: {
  shipping?: number;
  movements: Array<{ batchId: string | null; quantity: string; branchId?: string }>;
  sourceBatches?: Array<{ id: string; unitCost: number | null }>;
  destinationBatch?: { id: string; unitCost: number | null } | null;
  empresa?: string;
}) {
  const desde = opciones.empresa === EMPRESA_B ? SUCURSAL_B1 : SUCURSAL_A1;
  const hacia = opciones.empresa === EMPRESA_B ? SUCURSAL_B1 : SUCURSAL_A2;
  await db.execute(sql.raw(
    `INSERT INTO inventory_transfers (id, transfer_number, status, from_branch_id, to_branch_id, shipped_at)
     VALUES ('${id(31)}', 'TRF-AUDIT-1', 'COMPLETED', '${desde}', '${hacia}', now())`,
  ));
  await db.execute(sql.raw(
    `INSERT INTO inventory_transfer_items (id, transfer_id, item_id, shipped_quantity)
     VALUES ('${id(41)}', '${id(31)}', '${ARTICULO_A}', ${opciones.shipping ?? 2})`,
  ));
  for (const [indice, batch] of (opciones.sourceBatches ?? []).entries()) {
    await db.execute(sql.raw(
      `INSERT INTO inventory_batches (id, item_id, branch_id, lot_number, unit_cost, expiration_date)
       VALUES ('${batch.id}', '${ARTICULO_A}', '${desde}', 'LOTE-${indice + 1}', ${batch.unitCost ?? 'NULL'}, '2030-01-01')`,
    ));
  }
  for (const [indice, movement] of opciones.movements.entries()) {
    await db.execute(sql.raw(
      `INSERT INTO inventory_movements (id, branch_id, item_id, batch_id, type, quantity_change, reference_id)
       VALUES ('${id(500 + indice)}', '${movement.branchId ?? desde}', '${ARTICULO_A}', ${movement.batchId ? `'${movement.batchId}'` : 'NULL'},
         'TRANSFER', ${movement.quantity}, '${id(31)}')`,
    ));
  }
  if (opciones.destinationBatch) {
    await db.execute(sql.raw(
      `INSERT INTO inventory_batches (id, item_id, branch_id, lot_number, unit_cost, expiration_date)
       VALUES ('${opciones.destinationBatch.id}', '${ARTICULO_A}', '${hacia}', 'LOTE-DESTINO', ${opciones.destinationBatch.unitCost ?? 'NULL'}, '2030-01-01')`,
    ));
    await db.execute(sql.raw(
      `INSERT INTO inventory_movements (id, branch_id, item_id, batch_id, type, quantity_change, reference_id)
       VALUES ('${id(590)}', '${hacia}', '${ARTICULO_A}', '${opciones.destinationBatch.id}', 'TRANSFER', ${opciones.shipping ?? 2}, '${id(31)}')`,
    ));
  }
}

async function transferencias(empresa = EMPRESA_A) {
  const { rows } = await state.query(TRANSFER_TRACEABILITY_SQL, [empresa, 500]);
  return rows;
}

describe('QSR-06: transferencias (P0-01)', () => {
  it('reconstruible: la salida por lote existe y sólo faltó repartir el destino', async () => {
    await limpiar();
    await sembrarTransferencia({
      movements: [{ batchId: id(101), quantity: '-0.5' }, { batchId: id(102), quantity: '-1.5' }],
      sourceBatches: [{ id: id(101), unitCost: 100 }, { id: id(102), unitCost: 200 }],
      destinationBatch: { id: id(201), unitCost: null },
    });

    const filas = await transferencias();
    expect(filas).toHaveLength(1);
    expect(numero(filas[0].origin_batches)).toBe(2);
    expect(numero(filas[0].destination_batches)).toBe(1);

    const clasificado = classifyTransferRow(filas[0]);
    expect(clasificado.classe).toBe('RECONSTRUIBLE');
    expect(clasificado.motivos.join(' ')).toContain('2 lotes');
  });

  it('sin evidencia: el lote de origen ya no existe', async () => {
    await limpiar();
    await sembrarTransferencia({
      movements: [{ batchId: id(101), quantity: '-2' }],
      destinationBatch: { id: id(201), unitCost: null },
    });

    const [fila] = await transferencias();
    expect(numero(fila.missing_source_batches)).toBe(1);
    expect(classifyTransferRow(fila)).toMatchObject({ classe: 'SIN_EVIDENCIA' });
  });

  it('ambiguo: la salida registrada no cuadra con la cantidad enviada', async () => {
    await limpiar();
    await sembrarTransferencia({
      movements: [{ batchId: id(101), quantity: '-1' }],
      sourceBatches: [{ id: id(101), unitCost: 100 }],
      destinationBatch: { id: id(201), unitCost: null },
    });

    const [fila] = await transferencias();
    expect(classifyTransferRow(fila)).toMatchObject({ classe: 'AMBIGUO' });
  });

  it('no mezcla empresas: la transferencia de otra empresa queda fuera del alcance', async () => {
    await limpiar();
    await sembrarTransferencia({
      empresa: EMPRESA_B,
      movements: [{ batchId: bid(101), quantity: '-2' }],
      sourceBatches: [{ id: bid(101), unitCost: 100 }],
      destinationBatch: { id: bid(201), unitCost: null },
    });

    expect(await transferencias(EMPRESA_A)).toHaveLength(0);
  });
});

describe('QSR-06: CFDI con referencias ajenas (P0-02)', () => {
  async function sembrarCfdi(opciones: { supplierId: string | null; expenseId: string | null; issuerTin: string }) {
    await db.execute(sql.raw(
      `INSERT INTO cfdi_recibidos (id, company_id, invoice_uuid, issuer_tin, conciliation_status, matched_supplier_id, matched_expense_id, invoice_date)
       VALUES ('${id(71)}', '${EMPRESA_A}', 'uuid-audit-1', '${opciones.issuerTin}', 'MATCHED',
         ${opciones.supplierId ? `'${opciones.supplierId}'` : 'NULL'}, ${opciones.expenseId ? `'${opciones.expenseId}'` : 'NULL'}, now())`,
    ));
  }

  async function consultarCfdi() {
    const { rows } = await state.query(CFDI_FOREIGN_REFERENCE_SQL, [EMPRESA_A, 500]);
    return rows;
  }

  it('detecta el proveedor de otra empresa y no reasigna por coincidencia', async () => {
    await limpiar();
    await db.execute(sql.raw(`INSERT INTO suppliers (id, company_id, name, tax_id) VALUES
      ('${bid(11)}', '${EMPRESA_B}', 'Proveedor ajeno', 'AAA010101AAA'),
      ('${id(12)}', '${EMPRESA_A}', 'Proveedor propio', 'AAA010101AAA')`));
    await sembrarCfdi({ supplierId: bid(11), expenseId: null, issuerTin: 'AAA010101AAA' });

    const [fila] = await consultarCfdi();
    expect(fila.supplier_company_id).toBe(EMPRESA_B);
    const clasificado = classifyCfdiRow(fila);
    expect(clasificado.classe).toBe('AMBIGUO');
    expect(clasificado.motivos.join(' ')).toContain('confirmación');
  });

  it('sin candidato propio por RFC no hay con qué reconstruir', async () => {
    await limpiar();
    await db.execute(sql.raw(`INSERT INTO suppliers (id, company_id, name, tax_id)
      VALUES ('${bid(11)}', '${EMPRESA_B}', 'Proveedor ajeno', 'AAA010101AAA')`));
    await db.execute(sql.raw(`INSERT INTO operating_expenses (id, company_id, branch_id)
      VALUES ('${bid(13)}', '${EMPRESA_B}', '${SUCURSAL_B1}')`));
    await sembrarCfdi({ supplierId: bid(11), expenseId: bid(13), issuerTin: 'ZZZ010101ZZZ' });

    const [fila] = await consultarCfdi();
    const clasificado = classifyCfdiRow(fila);
    expect(clasificado.classe).toBe('SIN_EVIDENCIA');
    expect(clasificado.motivos.join(' ')).toContain('expense');
  });

  it('una referencia de la empresa propia no se reporta', async () => {
    await limpiar();
    await db.execute(sql.raw(`INSERT INTO suppliers (id, company_id, name, tax_id)
      VALUES ('${id(12)}', '${EMPRESA_A}', 'Proveedor propio', 'AAA010101AAA')`));
    await sembrarCfdi({ supplierId: id(12), expenseId: null, issuerTin: 'AAA010101AAA' });

    expect(await consultarCfdi()).toHaveLength(0);
  });
});

describe('QSR-06: cortes con varias fechas (P1-06)', () => {
  async function sembrarCorte(opciones: { businessDate: string; rawFile: boolean; nota: string }) {
    await db.execute(sql.raw(
      `INSERT INTO daily_sales_cuts (id, company_id, branch_id, business_date, source, status, total_sales, raw_file_url, validation_notes)
       VALUES ('${id(81)}', '${EMPRESA_A}', '${SUCURSAL_A1}', '${opciones.businessDate}', 'FILE', 'PENDING_REVIEW', 30000,
         ${opciones.rawFile ? "'r2://corte.xlsx'" : 'NULL'}, '${opciones.nota}')`,
    ));
  }

  async function consultarCortes() {
    const { rows } = await state.query(SALES_CUT_PERIOD_SQL, [EMPRESA_A, 500]);
    return rows;
  }

  const nota = (fechas: number, usada: string) =>
    `El archivo contiene datos de ${fechas} fechas distintas; se usó la más frecuente (${usada}).`;

  it('reconstruible cuando el archivo original sigue disponible', async () => {
    await limpiar();
    await sembrarCorte({ businessDate: '2026-11-01', rawFile: true, nota: nota(2, '2026-11-01') });

    const [fila] = await consultarCortes();
    expect(fila.has_raw_file).toBe(true);
    expect(classifySalesCutRow(fila)).toMatchObject({ classe: 'RECONSTRUIBLE' });
  });

  it('sin evidencia cuando no hay archivo: sólo queda el total agregado', async () => {
    await limpiar();
    await sembrarCorte({ businessDate: '2026-11-01', rawFile: false, nota: nota(7, '2026-11-01') });

    const [fila] = await consultarCortes();
    const clasificado = classifySalesCutRow(fila);
    expect(clasificado.classe).toBe('SIN_EVIDENCIA');
    expect(clasificado.motivos.join(' ')).toContain('total agregado');
  });

  it('ambiguo cuando la fecha del registro contradice la nota', async () => {
    await limpiar();
    await sembrarCorte({ businessDate: '2026-11-02', rawFile: true, nota: nota(2, '2026-11-01') });

    const [fila] = await consultarCortes();
    expect(classifySalesCutRow(fila)).toMatchObject({ classe: 'AMBIGUO' });
  });

  it('un corte de una sola fecha no se reporta', async () => {
    await limpiar();
    await sembrarCorte({ businessDate: '2026-11-01', rawFile: true, nota: 'La suma de formas de pago no cuadra.' });
    expect(await consultarCortes()).toHaveLength(0);
  });
});

describe('QSR-06: el reporte es de sólo lectura y compone el resumen', () => {
  it('clasifica sin modificar las filas consultadas', async () => {
    await limpiar();
    await sembrarTransferencia({
      movements: [{ batchId: id(101), quantity: '-0.5' }, { batchId: id(102), quantity: '-1.5' }],
      sourceBatches: [{ id: id(101), unitCost: 100 }, { id: id(102), unitCost: 200 }],
      destinationBatch: { id: id(201), unitCost: null },
    });
    const antes = await transferencias();

    const reporte = buildDiagnosis({ companyId: EMPRESA_A, limit: 500, transfers: antes, cfdi: [], salesCuts: [] });
    expect(reporte.readOnly).toBe(true);
    expect(reporte.summary.transfers).toEqual({ RECONSTRUIBLE: 1, AMBIGUO: 0, SIN_EVIDENCIA: 0 });

    const despues = await transferencias();
    expect(despues).toEqual(antes);
  });

  it('rechaza opciones inválidas sin tocar la base', () => {
    expect(() => parseDiagnosticArgs([])).toThrow(/--company/);
    expect(() => parseDiagnosticArgs(['--company=no-es-uuid'])).toThrow(/--company/);
    expect(() => parseDiagnosticArgs([`--company=${EMPRESA_A}`, '--limit=0'])).toThrow(/--limit/);
    expect(parseDiagnosticArgs([`--company=${EMPRESA_A}`])).toEqual({ companyId: EMPRESA_A, limit: 500 });
  });
});

function numero(value: unknown): number {
  return value === null || value === undefined ? 0 : Number(value);
}
