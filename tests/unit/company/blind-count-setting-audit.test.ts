import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { asc, eq, sql } from 'drizzle-orm';

const state = vi.hoisted(() => ({
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

import { db } from '@/lib/db';
import { companies, configChangeLogs, users } from '@/lib/db/schema';
import { updateBlindStockCountSetting } from '@/lib/inventory/blind-count-setting';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [companies, users, configChangeLogs]) {
    const config = getTableConfig(table);
    const columns = config.columns.map((column) => {
      const raw = column.getSQLType();
      const type = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw) ? raw : 'text';
      const defaultClause = column.name === 'id' && type === 'uuid' ? ' DEFAULT gen_random_uuid()' : '';
      return `"${column.name}" ${type}${column.name === 'id' ? ' PRIMARY KEY' : ''}${defaultClause}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`));
  }
}, 60_000);

afterAll(() => state.close());

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.execute(sql`DROP TRIGGER IF EXISTS fail_blind_audit ON config_change_logs`);
  await db.execute(sql`DROP FUNCTION IF EXISTS reject_blind_audit()`);
  await db.execute(sql`TRUNCATE config_change_logs, users, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A', blindStockCount: false },
    { id: companyB, name: 'Grupo B', blindStockCount: false },
  ]);
  await db.insert(users).values([
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA },
    { id: 'owner-b', email: 'owner-b@example.test', name: 'Owner B', role: 'OWNER', companyId: companyB },
  ]);
});

const readCompany = async (id: string) => (await db.select().from(companies).where(eq(companies.id, id)))[0];
const readLogs = async () => db.select().from(configChangeLogs).orderBy(asc(configChangeLogs.performedAt));

it('rejects missing, blank, or too-short human reason before opening transaction', async () => {
  for (const badReason of [undefined, '', '   ', 'abc']) {
    await expect(
      updateBlindStockCountSetting({
        companyId: companyA,
        actorId: 'owner-a',
        role: 'OWNER',
        enabled: true,
        reason: badReason as unknown as string,
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  }
  expect((await readCompany(companyA)).blindStockCount).toBe(false);
  expect(await readLogs()).toHaveLength(0);
});

it('rejects non-corporate roles and actors belonging to another company', async () => {
  await expect(
    updateBlindStockCountSetting({
      companyId: companyA,
      actorId: 'owner-a',
      role: 'GERENTE',
      enabled: true,
      reason: 'Intento de gerente sin permiso corporativo',
    }),
  ).rejects.toMatchObject({ statusCode: 403 });

  await expect(
    updateBlindStockCountSetting({
      companyId: companyA,
      actorId: 'owner-b',
      role: 'OWNER',
      enabled: true,
      reason: 'Intento de actor de otra empresa',
    }),
  ).rejects.toMatchObject({ statusCode: 403 });

  expect((await readCompany(companyA)).blindStockCount).toBe(false);
  expect(await readLogs()).toHaveLength(0);
});

it('persists canonical human reason, actor, and idempotent no-op atomically', async () => {
  const res = await updateBlindStockCountSetting({
    companyId: companyA,
    actorId: 'owner-a',
    role: 'OWNER',
    enabled: true,
    reason: '  Activar conteo ciego por auditoría trimestral  ',
  });
  expect(res).toEqual({ previous: false, current: true, changed: true });
  expect((await readCompany(companyA)).blindStockCount).toBe(true);

  const noOp = await updateBlindStockCountSetting({
    companyId: companyA,
    actorId: 'owner-a',
    role: 'OWNER',
    enabled: true,
    reason: 'Repetición sin cambio efectivo',
  });
  expect(noOp).toEqual({ previous: true, current: true, changed: false });

  const logs = await readLogs();
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    companyId: companyA,
    userId: 'owner-a',
    fieldName: 'blind_stock_count',
    oldValue: { blindStockCount: false },
    newValue: { blindStockCount: true },
    reason: 'Activar conteo ciego por auditoría trimestral',
  });
});

it('rolls back company blindStockCount on audit failure and succeeds on retry', async () => {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION reject_blind_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic blind audit failure'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER fail_blind_audit BEFORE INSERT ON config_change_logs
    FOR EACH ROW EXECUTE FUNCTION reject_blind_audit()
  `);

  await expect(
    updateBlindStockCountSetting({
      companyId: companyA,
      actorId: 'owner-a',
      role: 'OWNER',
      enabled: true,
      reason: 'Probar rollback atómico de conteo ciego',
    }),
  ).rejects.toThrow();

  expect((await readCompany(companyA)).blindStockCount).toBe(false);
  expect(await readLogs()).toHaveLength(0);

  await db.execute(sql`DROP TRIGGER fail_blind_audit ON config_change_logs`);
  const retried = await updateBlindStockCountSetting({
    companyId: companyA,
    actorId: 'owner-a',
    role: 'OWNER',
    enabled: true,
    reason: 'Reintentar activación tras recuperar auditoría',
  });
  expect(retried).toEqual({ previous: false, current: true, changed: true });
  expect((await readCompany(companyA)).blindStockCount).toBe(true);
  expect(await readLogs()).toHaveLength(1);
});

it('serializes concurrent blind count toggles into a consistent audit chain', async () => {
  const [r1, r2] = await Promise.all([
    updateBlindStockCountSetting({
      companyId: companyA,
      actorId: 'owner-a',
      role: 'OWNER',
      enabled: true,
      reason: 'Cambio paralelo activar conteo ciego',
    }),
    updateBlindStockCountSetting({
      companyId: companyA,
      actorId: 'owner-a',
      role: 'OWNER',
      enabled: false,
      reason: 'Cambio paralelo desactivar conteo ciego',
    }),
  ]);

  const logs = await readLogs();
  const changedCount = [r1, r2].filter((r) => r.changed).length;
  expect(logs).toHaveLength(changedCount);
  if (logs.length === 2) {
    expect((logs[0].oldValue as { blindStockCount: boolean }).blindStockCount).toBe(false);
    expect((logs[1].oldValue as { blindStockCount: boolean }).blindStockCount).toBe(
      (logs[0].newValue as { blindStockCount: boolean }).blindStockCount,
    );
    expect((logs[1].newValue as { blindStockCount: boolean }).blindStockCount).toBe(
      (await readCompany(companyA)).blindStockCount,
    );
  }
});
