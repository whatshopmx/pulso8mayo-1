import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: { id: 'owner-a', role: 'OWNER', companyId: 'aaaaaaaa-0000-4000-8000-000000000001' } as {
    id: string;
    role: string;
    companyId: string | null;
    functionalProfile?: string;
  } | null,
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  const { ApiError } = await import('@/lib/api/error');
  return {
    ...actual,
    requireRoleAuth: async (allowedRoles: readonly string[]) => {
      if (!state.user) throw ApiError.unauthorized();
      if (!state.user.companyId) throw ApiError.forbidden('Sin empresa');
      if (!allowedRoles.includes(state.user.role)) throw ApiError.forbidden('Rol no autorizado');
      return {
        user: state.user,
        tenantId: state.user.companyId,
      };
    },
  };
});

import { db } from '@/lib/db';
import { companies, configChangeLogs, users } from '@/lib/db/schema';
import { GET } from '@/app/api/company/audit-history/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchId = 'cccccccc-0000-4000-8000-000000000001';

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
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA };
  await db.execute(sql`TRUNCATE config_change_logs, users, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(users).values([
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA },
    { id: 'owner-b', email: 'owner-b@example.test', name: 'Owner B', role: 'OWNER', companyId: companyB },
  ]);

  const base = Date.UTC(2026, 11, 18, 12, 0, 0);
  await db.insert(configChangeLogs).values([
    {
      id: '11111111-0000-4000-8000-000000000001',
      companyId: companyA,
      userId: 'owner-a',
      fieldName: 'company.name',
      oldValue: 'Viejo',
      newValue: 'Grupo A',
      reason: 'Cambio de razón social',
      performedAt: new Date(base + 1000),
    },
    {
      id: '11111111-0000-4000-8000-000000000002',
      companyId: companyA,
      userId: 'owner-a',
      fieldName: 'managerAuthLimitCents',
      oldValue: 50000,
      newValue: 100000,
      reason: 'Ajuste de límite operativo',
      performedAt: new Date(base + 2000),
    },
    {
      id: '11111111-0000-4000-8000-000000000003',
      companyId: companyA,
      userId: 'owner-a',
      fieldName: `branch:${branchId}:UPDATE`,
      oldValue: { managerId: null },
      newValue: { managerId: 'owner-a' },
      reason: 'Asignación de gerente',
      performedAt: new Date(base + 3000),
    },
    {
      id: '11111111-0000-4000-8000-000000000004',
      companyId: companyA,
      userId: 'owner-a',
      fieldName: 'branches.imssRegistroPatronal',
      oldValue: { branchId, registroPatronal: null },
      newValue: { branchId, registroPatronal: 'Y1234567890' },
      reason: 'Alta de registro patronal',
      performedAt: new Date(base + 4000),
    },
    {
      id: '11111111-0000-4000-8000-000000000005',
      companyId: companyA,
      userId: 'owner-a',
      fieldName: 'branches.costingMethod',
      oldValue: { branchId, costingMethod: null },
      newValue: { branchId, costingMethod: 'AVERAGE_COST' },
      reason: 'Cambio a costo promedio',
      performedAt: new Date(base + 5000),
    },
    {
      id: '11111111-0000-4000-8000-000000000006',
      companyId: companyA,
      userId: 'owner-a',
      fieldName: 'blind_stock_count',
      oldValue: { blindStockCount: false },
      newValue: { blindStockCount: true },
      reason: 'Auditoría mensual ciega',
      performedAt: new Date(base + 6000),
    },
    {
      id: '11111111-0000-4000-8000-000000000007',
      companyId: companyA,
      userId: 'deleted-legacy-actor',
      fieldName: 'legacy.custom_setting',
      oldValue: null,
      newValue: { enabled: true, inviteToken: 'SECRET-LEGACY-TOKEN' },
      reason: null,
      performedAt: new Date(base + 7000),
    },
    {
      id: '22222222-0000-4000-8000-000000000001',
      companyId: companyB,
      userId: 'owner-b',
      fieldName: 'company.name',
      oldValue: 'B1',
      newValue: 'B2',
      reason: 'Empresa B privada',
      performedAt: new Date(base + 8000),
    },
  ]);
});

const getHistory = (qs = '') => GET(new NextRequest(`http://test/api/company/audit-history${qs}`));

it('enforces authentication, corporate role permissions, and functional profile restrictions', async () => {
  state.user = null;
  expect((await getHistory()).status).toBe(401);

  for (const role of ['GERENTE', 'EMPLEADO', 'SUPERVISOR', 'READONLY']) {
    state.user = { id: 'u-1', role, companyId: companyA };
    expect((await getHistory()).status).toBe(403);
  }

  for (const profile of ['FINANZAS', 'COMPRAS', 'RH']) {
    state.user = { id: `profile-${profile}`, role: 'ADMIN', companyId: companyA, functionalProfile: profile };
    expect((await getHistory()).status).toBe(403);
  }
});

it('classifies provenance across writers, isolates tenants, and preserves historical NULL/unresolved actors without token leakage', async () => {
  const res = await getHistory(`?companyId=${companyB}&limit=20`);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const body = await res.json();

  expect(body.data.scope.aud02FinancialDomainsIncluded).toBe(false);
  expect(body.data.entries).toHaveLength(7);
  expect(JSON.stringify(body)).not.toContain('Empresa B privada');
  expect(JSON.stringify(body)).not.toContain('SECRET-LEGACY-TOKEN');

  const byId = Object.fromEntries(body.data.entries.map((e: { id: string }) => [e.id, e]));
  expect(byId['11111111-0000-4000-8000-000000000001'].source).toBe('COMPANY_PROFILE');
  expect(byId['11111111-0000-4000-8000-000000000002'].source).toBe('OPERATING_CONFIG');
  expect(byId['11111111-0000-4000-8000-000000000003'].source).toBe('BRANCHES');
  expect(byId['11111111-0000-4000-8000-000000000004'].source).toBe('IMSS');
  expect(byId['11111111-0000-4000-8000-000000000005'].source).toBe('COSTING');
  expect(byId['11111111-0000-4000-8000-000000000006'].source).toBe('BLIND_STOCK_COUNT');

  const legacy = byId['11111111-0000-4000-8000-000000000007'];
  expect(legacy).toMatchObject({
    source: 'OTHER',
    reason: null,
    actor: { id: 'deleted-legacy-actor', name: null, resolved: false },
    before: { recorded: false, value: null },
    after: { recorded: true, value: { enabled: true } },
  });
});

it('supports source filtering and deterministic keyset cursor pagination without duplicates or gaps', async () => {
  const filtered = await (await getHistory('?source=COSTING')).json();
  expect(filtered.data.entries).toHaveLength(1);
  expect(filtered.data.entries[0].fieldName).toBe('branches.costingMethod');

  const page1 = await (await getHistory('?limit=3')).json();
  expect(page1.data.entries).toHaveLength(3);
  expect(page1.data.pageInfo.hasMore).toBe(true);
  expect(page1.data.pageInfo.nextCursor).toBeTruthy();

  const page2 = await (await getHistory(`?limit=3&cursor=${page1.data.pageInfo.nextCursor}`)).json();
  expect(page2.data.entries).toHaveLength(3);
  expect(page2.data.pageInfo.hasMore).toBe(true);

  const page3 = await (await getHistory(`?limit=3&cursor=${page2.data.pageInfo.nextCursor}`)).json();
  expect(page3.data.entries).toHaveLength(1);
  expect(page3.data.pageInfo.hasMore).toBe(false);
  expect(page3.data.pageInfo.nextCursor).toBeNull();

  const allIds = [...page1.data.entries, ...page2.data.entries, ...page3.data.entries].map((e: { id: string }) => e.id);
  expect(new Set(allIds).size).toBe(7);

  expect((await getHistory('?cursor=not-a-valid-cursor')).status).toBe(400);
  expect((await getHistory('?source=UNKNOWN_SOURCE')).status).toBe(400);
});
