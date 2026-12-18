import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  sessionUser: null as { id: string; email: string } | null,
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}));

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      getSession: async () => (state.sessionUser ? { user: state.sessionUser } : null),
    },
  },
}));

vi.mock('@/lib/services/holiday-catalog', () => ({
  HolidayCatalogService: {
    seedHolidaysForCompany: vi.fn(async () => undefined),
  },
}));

import { db } from '@/lib/db';
import { branches, companies, tenantOperatingConfig, users } from '@/lib/db/schema';
import { POST as onboardingPOST } from '@/app/api/onboarding/route';
import { POST as companiesPOST } from '@/app/api/companies/route';

const existingCompanyId = 'aaaaaaaa-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [companies, branches, users, tenantOperatingConfig]) {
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
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.sessionUser = null;

  await db.execute(sql`DROP TRIGGER IF EXISTS fail_bootstrap_branch ON branches`);
  await db.execute(sql`DROP FUNCTION IF EXISTS reject_bootstrap_branch()`);
  await db.execute(sql`TRUNCATE tenant_operating_config, users, branches, companies`);

  await db.insert(companies).values({ id: existingCompanyId, name: 'Empresa Existente' });
  await db.insert(users).values([
    { id: 'fresh-user', email: 'fresh@example.test', name: 'Nuevo', role: 'EMPLEADO', companyId: null, branchId: null },
    { id: 'associated-owner', email: 'owner@example.test', name: 'Owner', role: 'OWNER', companyId: existingCompanyId, branchId: null },
  ]);
});

const postOnboarding = (body: Record<string, unknown>) =>
  onboardingPOST(
    new NextRequest('http://test/api/onboarding', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const postCompanies = (body: Record<string, unknown>) =>
  companiesPOST(
    new NextRequest('http://test/api/companies', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

it('rejects unauthenticated requests with 401 on both onboarding and companies', async () => {
  expect((await postOnboarding({ companyName: 'Nueva', branchName: 'Matriz' })).status).toBe(401);
  expect((await postCompanies({ name: 'Nueva' })).status).toBe(401);
  expect(await db.select().from(companies)).toHaveLength(1);
});

it('rejects missing companyName or branchName on onboarding before creating an orphan company', async () => {
  state.sessionUser = { id: 'fresh-user', email: 'fresh@example.test' };
  expect((await postOnboarding({ companyName: 'Sin Sucursal', branchName: '   ' })).status).toBe(400);
  expect((await postOnboarding({ companyName: '', branchName: 'Matriz' })).status).toBe(400);
  expect(await db.select().from(companies)).toHaveLength(1);
  expect(await db.select().from(branches)).toHaveLength(0);
});

it('rejects an already-associated user with 409 on both onboarding and companies without mutating membership', async () => {
  state.sessionUser = { id: 'associated-owner', email: 'owner@example.test' };
  const beforeUser = (await db.select().from(users).where(eq(users.id, 'associated-owner')))[0];

  expect((await postOnboarding({ companyName: 'Duplicada', branchName: 'Matriz' })).status).toBe(409);
  expect((await postCompanies({ name: 'Duplicada 2' })).status).toBe(409);

  expect((await db.select().from(users).where(eq(users.id, 'associated-owner')))[0]).toEqual(beforeUser);
  expect(await db.select().from(companies)).toHaveLength(1);
  expect(await db.select().from(branches)).toHaveLength(0);
});

it('rolls back company, operating config, and user assignment when branch creation fails in onboarding, and succeeds on retry', async () => {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION reject_bootstrap_branch() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic branch insert failure'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER fail_bootstrap_branch BEFORE INSERT ON branches
    FOR EACH ROW EXECUTE FUNCTION reject_bootstrap_branch()
  `);

  state.sessionUser = { id: 'fresh-user', email: 'fresh@example.test' };
  const failed = await postOnboarding({ companyName: 'Grupo Atomico', branchName: 'Sucursal 1', address: 'Av. Central 10' });
  expect(failed.status).toBe(500);

  expect(await db.select().from(companies)).toHaveLength(1);
  expect(await db.select().from(tenantOperatingConfig)).toHaveLength(0);
  expect((await db.select().from(users).where(eq(users.id, 'fresh-user')))[0]).toMatchObject({ companyId: null, branchId: null });

  await db.execute(sql`DROP TRIGGER fail_bootstrap_branch ON branches`);
  const retried = await postOnboarding({ companyName: 'Grupo Atomico', branchName: 'Sucursal 1', address: 'Av. Central 10' });
  expect(retried.status).toBe(200);

  const payload = await retried.json();
  expect(payload.success).toBe(true);
  expect(await db.select().from(companies)).toHaveLength(2);
  expect(await db.select().from(branches)).toHaveLength(1);
  expect(await db.select().from(tenantOperatingConfig)).toHaveLength(1);
  expect((await db.select().from(users).where(eq(users.id, 'fresh-user')))[0]).toMatchObject({
    companyId: payload.company.id,
    branchId: payload.branch.id,
    role: 'ADMIN',
  });
});

it('serializes concurrent duplicate onboarding requests so only one creates a company and the second returns 409', async () => {
  state.sessionUser = { id: 'fresh-user', email: 'fresh@example.test' };
  const [r1, r2] = await Promise.all([
    postOnboarding({ companyName: 'Grupo Paralelo', branchName: 'Sucursal A' }),
    postOnboarding({ companyName: 'Grupo Paralelo', branchName: 'Sucursal A' }),
  ]);

  expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 409]);
  expect(await db.select().from(companies)).toHaveLength(2);
  expect(await db.select().from(branches)).toHaveLength(1);
});
