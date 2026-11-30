import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * QSR-07 — la migración `0185_inv06_transfer_quantities_decimal` corre sobre SQL
 * real: conserva los enteros existentes, deja las cuatro columnas en
 * numeric(12,4) y rechaza cantidades negativas incluso por escritura directa.
 *
 * La precisión (más de 4 decimales) se rechaza en el servicio, no en la
 * columna: Postgres redondea antes de evaluar cualquier CHECK, así que aquí se
 * documenta el redondeo en lugar de fingir que la base lo impide.
 */

const state = vi.hoisted(() => {
  type Exec = (texto: string) => Promise<unknown>;
  type Query = (texto: string, parametros?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  return {
    close: async () => {},
    // Se sustituyen por el cliente PGlite real en el mock de abajo.
    exec: (async () => undefined) as Exec,
    query: (async () => ({ rows: [] as Record<string, unknown>[] })) as Query,
  };
});
vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  state.exec = (texto: string) => client.exec(texto);
  state.query = (texto: string, parametros?: unknown[]) =>
    client.query<Record<string, unknown>>(texto, parametros);
  return { db: drizzle(client) };
});

const MIGRATION = readFileSync(
  fileURLToPath(new URL('../../../drizzle/0185_inv06_transfer_quantities_decimal.sql', import.meta.url)),
  'utf8',
);

const LEGACY_TABLE = `
CREATE TABLE "inventory_transfer_items" (
  "id" uuid PRIMARY KEY,
  "transfer_id" uuid NOT NULL,
  "item_id" uuid NOT NULL,
  "batch_id" uuid,
  "requested_quantity" integer NOT NULL,
  "approved_quantity" integer,
  "shipped_quantity" integer,
  "received_quantity" integer,
  "notes" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);`;

const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function columnas() {
  const { rows } = await state.query(
    `SELECT column_name, data_type, numeric_precision, numeric_scale
       FROM information_schema.columns
      WHERE table_name = 'inventory_transfer_items'
        AND column_name IN ('requested_quantity','approved_quantity','shipped_quantity','received_quantity')
      ORDER BY column_name`,
  );
  return rows;
}

beforeAll(async () => {
  // Importar el módulo dispara el mock y crea el cliente PGlite real.
  await import('@/lib/db');
  await state.exec(LEGACY_TABLE);
  // Enteros representativos: cero, unitario, fracción imposible en el esquema
  // viejo, y una fila con columnas opcionales en NULL.
  await state.exec(`
    INSERT INTO "inventory_transfer_items"
      ("id","transfer_id","item_id","requested_quantity","approved_quantity","shipped_quantity","received_quantity")
    VALUES
      ('${id(1)}','${id(11)}','${id(21)}', 0,   NULL, NULL, NULL),
      ('${id(2)}','${id(11)}','${id(21)}', 5,   5,    5,    5),
      ('${id(3)}','${id(12)}','${id(22)}', 100, 40,   40,   0);`);
}, 60_000);

afterAll(() => state.close());

describe('QSR-07: migración de cantidades a numeric(12,4)', () => {
  it('el journal registra la migración con el nombre del archivo', async () => {
    const journal = JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../drizzle/meta/_journal.json', import.meta.url)), 'utf8'),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const entrada = journal.entries.find(e => e.tag === '0185_inv06_transfer_quantities_decimal');
    expect(entrada?.idx).toBe(185);
  });

  it('conserva los enteros existentes sin perder valor', async () => {
    await state.exec(MIGRATION);

    const { rows } = await state.query(
      `SELECT id::text AS id, requested_quantity::text AS solicitado, approved_quantity::text AS aprobado,
              shipped_quantity::text AS enviado, received_quantity::text AS recibido
         FROM "inventory_transfer_items" ORDER BY id`,
    );
    expect(rows).toEqual([
      { id: id(1), solicitado: '0.0000', aprobado: null, enviado: null, recibido: null },
      { id: id(2), solicitado: '5.0000', aprobado: '5.0000', enviado: '5.0000', recibido: '5.0000' },
      { id: id(3), solicitado: '100.0000', aprobado: '40.0000', enviado: '40.0000', recibido: '0.0000' },
    ]);
  });

  it('las cuatro columnas quedan en numeric(12,4)', async () => {
    const filas = await columnas();
    expect(filas).toHaveLength(4);
    for (const fila of filas) {
      expect(fila).toMatchObject({ data_type: 'numeric', numeric_precision: 12, numeric_scale: 4 });
    }
  });

  it('admite fracciones de hasta 4 decimales', async () => {
    await state.exec(`UPDATE "inventory_transfer_items" SET requested_quantity = 1.5, approved_quantity = 1.5 WHERE id = '${id(1)}'`);
    const { rows } = await state.query(
      `SELECT requested_quantity::text AS solicitado FROM "inventory_transfer_items" WHERE id = '${id(1)}'`,
    );
    expect(rows[0].solicitado).toBe('1.5000');
  });

  it('rechaza una cantidad negativa por escritura directa', async () => {
    await expect(
      state.exec(`UPDATE "inventory_transfer_items" SET requested_quantity = -1 WHERE id = '${id(2)}'`),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      state.exec(`UPDATE "inventory_transfer_items" SET approved_quantity = -0.5 WHERE id = '${id(2)}'`),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('documenta el redondeo de la columna: la precisión se valida en el servicio', async () => {
    await state.exec(`UPDATE "inventory_transfer_items" SET requested_quantity = 0.33335 WHERE id = '${id(2)}'`);
    const { rows } = await state.query(
      `SELECT requested_quantity::text AS solicitado FROM "inventory_transfer_items" WHERE id = '${id(2)}'`,
    );
    expect(rows[0].solicitado).toBe('0.3334');
  });
});
