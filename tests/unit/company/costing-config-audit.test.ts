import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { asc, eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: { id: 'owner-a', role: 'OWNER', branchId: null as string | null },
  tenant: { id: 'aaaaaaaa-0000-4000-8000-000000000001' },
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

vi.mock('@/lib/tenant-context', () => ({
  requireTenant: async () => state.tenant,
  requireAuth: async () => ({ user: state.user }),
}));

import { db } from '@/lib/db';
import { branches, companies, configChangeLogs, users } from '@/lib/db/schema';
import { PATCH } from '@/app/api/inventory/costing/config/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';

beforeAll(async () => {
  for (const table of [companies, users, branches, configChangeLogs]) {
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
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.tenant = { id: companyA };
  state.user = { id: 'owner-a', role: 'OWNER', branchId: null };

  await db.execute(sql`DROP TRIGGER IF EXISTS fail_costing_audit ON config_change_logs`);
  await db.execute(sql`DROP FUNCTION IF EXISTS reject_costing_audit()`);
  await db.execute(sql`TRUNCATE config_change_logs, users, branches, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A', costingMethod: 'LAST_COST' },
    { id: companyB, name: 'Grupo B', costingMethod: 'LAST_COST' },
  ]);
  await db.insert(users).values([
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA, branchId: null },
    { id: 'mgr-a1', email: 'mgr-a1@example.test', name: 'Gerente A1', role: 'GERENTE', companyId: companyA, branchId: branchA1 },
    { id: 'emp-a1', email: 'emp-a1@example.test', name: 'Empleado A1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal Norte', costingMethod: null, active: true },
    { id: branchA2, companyId: companyA, name: 'Sucursal Sur', costingMethod: 'LAST_COST', active: true },
    { id: branchB1, companyId: companyB, name: 'Sucursal B', costingMethod: null, active: true },
  ]);
});

const patch = (body: Record<string, unknown>) =>
  PATCH(
    new NextRequest('http://test/api/inventory/costing/config', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const readBranch = async (id: string) => (await db.select().from(branches).where(eq(branches.id, id)))[0];
const readLogs = async () => db.select().from(configChangeLogs).orderBy(asc(configChangeLogs.performedAt));

it('rejects missing, blank, or too-short reason before writing', async () => {
  for (const badReason of [undefined, '', '   ', 'abc']) {
    const res = await patch({ branchId: branchA1, method: 'AVERAGE_COST', ...(badReason !== undefined ? { reason: badReason } : {}) });
    expect(res.status).toBe(400);
  }
  expect((await readBranch(branchA1)).costingMethod).toBeNull();
  expect(await readLogs()).toHaveLength(0);
});

it('enforces role permissions, branch scope (including uppercase UUID), and company isolation', async () => {
  state.user = { id: 'emp-a1', role: 'EMPLEADO', branchId: branchA1 };
  expect((await patch({ branchId: branchA1, method: 'AVERAGE_COST', reason: 'Intento sin permisos de inventario' })).status).toBe(403);

  state.user = { id: 'mgr-a1', role: 'GERENTE', branchId: branchA1 };
  expect((await patch({ branchId: branchA2.toUpperCase(), method: 'AVERAGE_COST', reason: 'Intento fuera de alcance de sucursal' })).status).toBe(403);

  state.user = { id: 'owner-a', role: 'OWNER', branchId: null };
  const foreignRes = await patch({ branchId: branchB1, method: 'AVERAGE_COST', reason: 'Intento sobre empresa ajena' });
  expect([400, 403, 404]).toContain(foreignRes.status);

  expect((await readBranch(branchA1)).costingMethod).toBeNull();
  expect((await readBranch(branchA2)).costingMethod).toBe('LAST_COST');
  expect((await readBranch(branchB1)).costingMethod).toBeNull();
  expect(await readLogs()).toHaveLength(0);
});

it('updates and resets branch costing method atomically with actor, canonical reason, and idempotent no-op', async () => {
  const res1 = await patch({ branchId: branchA1.toUpperCase(), method: 'AVERAGE_COST', reason: '  Cambio a costo promedio por auditoría de insumos  ' });
  expect(res1.status).toBe(200);
  expect((await readBranch(branchA1)).costingMethod).toBe('AVERAGE_COST');

  // Idempotent repeat -> 200, zero duplicate audit logs
  const resNoOp = await patch({ branchId: branchA1, method: 'AVERAGE_COST', reason: 'Repetición idéntica sin cambio real' });
  expect(resNoOp.status).toBe(200);

  // Reset to company default (null)
  const resReset = await patch({ branchId: branchA1, reset: true, reason: 'Restablecer método corporativo tras cierre mensual' });
  expect(resReset.status).toBe(200);
  expect((await readBranch(branchA1)).costingMethod).toBeNull();

  // Repeated reset -> no-op
  const resResetNoOp = await patch({ branchId: branchA1, reset: true, reason: 'Segundo reset sin cambio real' });
  expect(resResetNoOp.status).toBe(200);

  const logs = await readLogs();
  expect(logs).toHaveLength(2);
  expect(logs[0]).toMatchObject({
    companyId: companyA,
    userId: 'owner-a',
    fieldName: 'branches.costingMethod',
    oldValue: { branchId: branchA1, branchName: 'Sucursal Norte', costingMethod: null },
    newValue: { branchId: branchA1, branchName: 'Sucursal Norte', costingMethod: 'AVERAGE_COST' },
    reason: 'Cambio a costo promedio por auditoría de insumos',
  });
  expect(logs[1]).toMatchObject({
    companyId: companyA,
    userId: 'owner-a',
    fieldName: 'branches.costingMethod',
    oldValue: { branchId: branchA1, branchName: 'Sucursal Norte', costingMethod: 'AVERAGE_COST' },
    newValue: { branchId: branchA1, branchName: 'Sucursal Norte', costingMethod: null },
    reason: 'Restablecer método corporativo tras cierre mensual',
  });
});

it('rolls back branch costingMethod when audit persistence fails, and succeeds on retry', async () => {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION reject_costing_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic costing audit failure'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER fail_costing_audit BEFORE INSERT ON config_change_logs
    FOR EACH ROW EXECUTE FUNCTION reject_costing_audit()
  `);

  const failed = await patch({ branchId: branchA1, method: 'AVERAGE_COST', reason: 'Probar rollback atómico de costeo' });
  expect(failed.status).toBe(500);
  expect((await readBranch(branchA1)).costingMethod).toBeNull();
  expect(await readLogs()).toHaveLength(0);

  await db.execute(sql`DROP TRIGGER fail_costing_audit ON config_change_logs`);
  const retried = await patch({ branchId: branchA1, method: 'AVERAGE_COST', reason: 'Reintentar cambio tras recuperar auditoría' });
  expect(retried.status).toBe(200);
  expect((await readBranch(branchA1)).costingMethod).toBe('AVERAGE_COST');
  expect(await readLogs()).toHaveLength(1);
});

it('serializes concurrent costing updates into an unbroken audit chain', async () => {
  const [r1, r2] = await Promise.all([
    patch({ branchId: branchA1, method: 'AVERAGE_COST', reason: 'Actualización paralela A de costeo' }),
    patch({ branchId: branchA1, method: 'LAST_COST', reason: 'Actualización paralela B de costeo' }),
  ]);
  expect(r1.status).toBe(200);
  expect(r2.status).toBe(200);

  const logs = await readLogs();
  expect(logs).toHaveLength(2);
  expect((logs[0].oldValue as { costingMethod: string | null }).costingMethod).toBeNull();
  expect((logs[1].oldValue as { costingMethod: string | null }).costingMethod).toBe(
    (logs[0].newValue as { costingMethod: string | null }).costingMethod,
  );
  expect((logs[1].newValue as { costingMethod: string | null }).costingMethod).toBe(
    (await readBranch(branchA1)).costingMethod,
  );
});
