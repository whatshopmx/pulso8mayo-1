import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { asc, eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: { id: 'owner-a', role: 'OWNER', companyId: 'aaaaaaaa-0000-4000-8000-000000000001' } as {
    id: string;
    role: string;
    companyId: string | null;
  } | null,
  functionalProfile: null as string | null,
  sentEmails: [] as Array<Record<string, unknown>>,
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
      getSession: async () => (state.user ? { user: state.user } : null),
    },
  },
}));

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
        user: {
          ...state.user,
          functionalProfile: state.functionalProfile ?? undefined,
        },
        companyId: state.user.companyId,
      };
    },
  };
});

vi.mock('resend', () => ({
  Resend: class MockResend {
    emails = {
      send: async (payload: Record<string, unknown>) => {
        state.sentEmails.push(payload);
        return { data: { id: 'sim-email-1' }, error: null };
      },
    };
  },
}));

import { db } from '@/lib/db';
import { branches, companies, configChangeLogs, users } from '@/lib/db/schema';
import { POST as inviteManagerPOST } from '@/app/api/branches/invite-manager/route';
import { POST as billingPOST } from '@/app/api/billing/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchInactive = 'cccccccc-0000-4000-8000-000000000002';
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
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA };
  state.functionalProfile = null;
  state.sentEmails = [];

  await db.execute(sql`DROP TRIGGER IF EXISTS fail_e4f_audit ON config_change_logs`);
  await db.execute(sql`DROP FUNCTION IF EXISTS reject_e4f_audit()`);
  await db.execute(sql`TRUNCATE config_change_logs, users, branches, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A', plan: 'FREE', billingStatus: 'ACTIVE' },
    { id: companyB, name: 'Grupo B', plan: 'FREE', billingStatus: 'ACTIVE' },
  ]);
  await db.insert(users).values([
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA },
    { id: 'finanzas-a', email: 'finanzas-a@example.test', name: 'Finanzas A', role: 'ADMIN', companyId: companyA },
    { id: 'gerente-a', email: 'gerente-a@example.test', name: 'Gerente A', role: 'GERENTE', companyId: companyA },
    { id: 'emp-a', email: 'emp-a@example.test', name: 'Empleado A', role: 'EMPLEADO', companyId: companyA },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal Norte', managerInviteToken: null, active: true },
    { id: branchInactive, companyId: companyA, name: 'Sucursal Cerrada', managerInviteToken: null, active: false },
    { id: branchB1, companyId: companyB, name: 'Sucursal B', managerInviteToken: null, active: true },
  ]);
});

const postInvite = (body: Record<string, unknown>) =>
  inviteManagerPOST(
    new NextRequest('http://test/api/branches/invite-manager', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const postBilling = (body: Record<string, unknown>) =>
  billingPOST(
    new NextRequest('http://test/api/billing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const readLogs = async () => db.select().from(configChangeLogs).orderBy(asc(configChangeLogs.performedAt));

it('rejects non-corporate roles and FINANZAS profile on invite-manager without sending simulated email or mutating branch', async () => {
  for (const [id, role, profile] of [
    ['emp-a', 'EMPLEADO', null],
    ['gerente-a', 'GERENTE', null],
    ['finanzas-a', 'ADMIN', 'FINANZAS'],
  ] as const) {
    state.user = { id, role, companyId: companyA };
    state.functionalProfile = profile;
    const res = await postInvite({ branchId: branchA1, email: 'candidate@example.test' });
    expect(res.status).toBe(403);
  }

  expect(state.sentEmails).toHaveLength(0);
  expect((await db.select().from(branches).where(eq(branches.id, branchA1)))[0].managerInviteToken).toBeNull();
  expect(await readLogs()).toHaveLength(0);
});

it('rejects foreign or inactive branches on invite-manager and audits only public metadata on valid issuance', async () => {
  expect((await postInvite({ branchId: branchB1, email: 'candidate@example.test' })).status).toBe(404);
  expect((await postInvite({ branchId: branchInactive, email: 'candidate@example.test' })).status).toBe(400);
  expect(state.sentEmails).toHaveLength(0);

  const ok = await postInvite({ branchId: branchA1, email: 'candidate@example.test' });
  expect(ok.status).toBe(200);
  const payload = await ok.json();
  const issuedToken = payload.data.managerInviteToken as string;
  expect(issuedToken).toMatch(/^[0-9a-f-]{36}$/i);
  expect(state.sentEmails).toHaveLength(1);

  const logs = await readLogs();
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    companyId: companyA,
    userId: 'owner-a',
    fieldName: 'branches.manager_invite_issued',
    newValue: { branchId: branchA1, branchName: 'Sucursal Norte', role: 'GERENTE', tokenGenerated: true },
  });
  const serialized = JSON.stringify(logs);
  expect(serialized).not.toContain(issuedToken);
  expect(serialized).not.toContain('candidate@example.test');
});

it('enforces OWNER/ADMIN authorization on POST /api/billing and returns 400 on invalid planId', async () => {
  state.user = null;
  expect((await postBilling({ planId: 'PRO' })).status).toBe(401);

  for (const [id, role] of [
    ['emp-a', 'EMPLEADO'],
    ['gerente-a', 'GERENTE'],
  ] as const) {
    state.user = { id, role, companyId: companyA };
    expect((await postBilling({ planId: 'PRO' })).status).toBe(403);
  }

  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA };
  expect((await postBilling({ planId: 'INVALID_PLAN' })).status).toBe(400);

  expect((await db.select().from(companies).where(eq(companies.id, companyA)))[0].plan).toBe('FREE');
  expect(await readLogs()).toHaveLength(0);
});

it('updates simulated subscription plan atomically with audit trail, explicit simulated flag, idempotency, and rollback', async () => {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION reject_e4f_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic billing audit failure'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER fail_e4f_audit BEFORE INSERT ON config_change_logs
    FOR EACH ROW EXECUTE FUNCTION reject_e4f_audit()
  `);

  const failed = await postBilling({ planId: 'PRO' });
  expect(failed.status).toBe(500);
  expect((await db.select().from(companies).where(eq(companies.id, companyA)))[0].plan).toBe('FREE');
  expect(await readLogs()).toHaveLength(0);

  await db.execute(sql`DROP TRIGGER fail_e4f_audit ON config_change_logs`);
  const ok = await postBilling({ planId: 'PRO' });
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({ success: true, simulated: true, changed: true, planId: 'PRO' });
  expect((await db.select().from(companies).where(eq(companies.id, companyA)))[0].plan).toBe('PRO');

  // Idempotent repeat -> 0 additional audit logs
  const repeat = await postBilling({ planId: 'PRO' });
  expect(repeat.status).toBe(200);
  expect(await repeat.json()).toMatchObject({ success: true, simulated: true, changed: false, planId: 'PRO' });

  const logs = await readLogs();
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    companyId: companyA,
    userId: 'owner-a',
    fieldName: 'company.subscription_plan',
    oldValue: { plan: 'FREE', billingStatus: 'ACTIVE' },
    newValue: { plan: 'PRO', billingStatus: 'ACTIVE', simulated: true },
  });
});
