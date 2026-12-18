import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  sessionId: null as string | null,
  signups: 0,
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      getSession: async () => (state.sessionId ? { user: { id: state.sessionId } } : null),
      signUpEmail: async ({ body }: { body: { email: string; name: string } }) => {
        state.signups++;
        const { db } = await import('@/lib/db');
        const { users } = await import('@/lib/db/schema');
        const id = `created-subject-${state.signups}`;
        await db.insert(users).values({ id, email: body.email, name: body.name, role: 'EMPLEADO', emailVerified: false });
        return { user: { id } };
      },
    },
  },
}));

import { db } from '@/lib/db';
import { branches, companies, configChangeLogs, users } from '@/lib/db/schema';
import { POST } from '@/app/api/join/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const branchInactive = 'cccccccc-0000-4000-8000-000000000003';
const empToken = 'dddddddd-0000-4000-8000-000000000001';
const mgrToken = 'dddddddd-0000-4000-8000-000000000002';
const inactiveToken = 'dddddddd-0000-4000-8000-000000000003';
const ambiguousToken = 'dddddddd-0000-4000-8000-000000000004';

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
  state.sessionId = null;
  state.signups = 0;
  await db.execute(sql`DROP TRIGGER IF EXISTS fail_join_audit ON config_change_logs`);
  await db.execute(sql`DROP FUNCTION IF EXISTS reject_join_audit()`);
  await db.execute(sql`TRUNCATE config_change_logs, users, branches, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal Norte', inviteToken: empToken, managerInviteToken: mgrToken, active: true },
    { id: branchA2, companyId: companyA, name: 'Sucursal Sur', active: true },
    { id: branchInactive, companyId: companyA, name: 'Sucursal Cerrada', inviteToken: inactiveToken, active: false },
  ]);
  await db.insert(users).values([
    { id: 'unassigned', email: 'unassigned@example.test', name: 'Libre', role: 'EMPLEADO', companyId: null, branchId: null, emailVerified: false },
    { id: 'emp-a', email: 'emp-a@example.test', name: 'Empleado A', role: 'EMPLEADO', companyId: companyA, branchId: branchA2, emailVerified: true },
    { id: 'mgr-a', email: 'mgr-a@example.test', name: 'Gerente A', role: 'GERENTE', companyId: companyA, branchId: branchA2, emailVerified: true },
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA, branchId: null, emailVerified: true },
    { id: 'admin-a', email: 'admin-a@example.test', name: 'Admin A', role: 'ADMIN', companyId: companyA, branchId: null, emailVerified: true },
    { id: 'foreign-emp', email: 'foreign@example.test', name: 'Otro Tenant', role: 'EMPLEADO', companyId: companyB, branchId: null, emailVerified: true },
  ]);
});

const join = (body: Record<string, unknown>) =>
  POST(
    new NextRequest('http://test/api/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

const readUser = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
const readBranch = async (id: string) => (await db.select().from(branches).where(eq(branches.id, id)))[0];
const readLogs = async () => db.select().from(configChangeLogs);

it('rejects inactive branch invitations without mutating user or creating auth accounts', async () => {
  state.sessionId = 'unassigned';
  const before = await readUser('unassigned');
  const res = await join({ email: before.email, inviteToken: inactiveToken });
  expect(res.status).toBe(400);
  expect(await readUser('unassigned')).toEqual(before);
  expect(await readLogs()).toHaveLength(0);

  state.sessionId = null;
  const signupRes = await join({ name: 'Nuevo', email: 'new-inactive@example.test', password: 'Fixture-password-2026!', inviteToken: inactiveToken });
  expect(signupRes.status).toBe(400);
  expect(state.signups).toBe(0);
});

it('rejects ambiguous invite tokens (cross-branch and same-branch role collision)', async () => {
  await db.update(branches).set({ inviteToken: ambiguousToken }).where(eq(branches.id, branchA1));
  await db.update(branches).set({ managerInviteToken: ambiguousToken }).where(eq(branches.id, branchA2));
  state.sessionId = 'unassigned';
  const before = await readUser('unassigned');
  expect((await join({ email: before.email, inviteToken: ambiguousToken })).status).toBe(409);
  expect(await readUser('unassigned')).toEqual(before);

  await db.update(branches).set({ managerInviteToken: null }).where(eq(branches.id, branchA2));
  await db.update(branches).set({ managerInviteToken: ambiguousToken }).where(eq(branches.id, branchA1));
  expect((await join({ email: before.email, inviteToken: ambiguousToken })).status).toBe(409);
  expect(await readUser('unassigned')).toEqual(before);
  expect(await readLogs()).toHaveLength(0);
});

it('rejects cross-company membership transfer for an existing account', async () => {
  state.sessionId = 'foreign-emp';
  const before = await readUser('foreign-emp');
  const res = await join({ email: before.email, inviteToken: empToken });
  expect(res.status).toBe(409);
  expect(await readUser('foreign-emp')).toEqual(before);
  expect(await readLogs()).toHaveLength(0);
});

it('rejects overwriting privileged roles (OWNER, ADMIN) and demoting GERENTE via employee invite', async () => {
  for (const id of ['owner-a', 'admin-a']) {
    state.sessionId = id;
    const before = await readUser(id);
    const res = await join({ email: before.email, inviteToken: mgrToken });
    expect(res.status).toBe(409);
    expect(await readUser(id)).toEqual(before);
  }

  state.sessionId = 'mgr-a';
  const mgrBefore = await readUser('mgr-a');
  const demoteRes = await join({ email: mgrBefore.email, inviteToken: empToken });
  expect(demoteRes.status).toBe(409);
  expect(await readUser('mgr-a')).toEqual(mgrBefore);
  expect((await readBranch(branchA1)).managerId).toBeNull();
  expect(await readLogs()).toHaveLength(0);
});

it('assigns manager, user membership, and audit events atomically with real actor/reason and no token leakage', async () => {
  state.sessionId = 'emp-a';
  const res = await join({ email: 'emp-a@example.test', inviteToken: mgrToken });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.data).toMatchObject({ userId: 'emp-a', existing: true, role: 'GERENTE', replayed: false });

  expect(await readUser('emp-a')).toMatchObject({ companyId: companyA, branchId: branchA1, role: 'GERENTE' });
  expect((await readBranch(branchA1)).managerId).toBe('emp-a');

  const logs = await readLogs();
  expect(logs).toHaveLength(2);
  const serialized = JSON.stringify(logs);
  expect(serialized).not.toContain(mgrToken);
  expect(serialized).not.toContain(empToken);
  expect(serialized).not.toContain('inviteToken');
  expect(serialized).not.toContain('managerInviteToken');

  const branchLog = logs.find((l) => l.fieldName === `branch:${branchA1}:UPDATE`);
  const memberLog = logs.find((l) => l.fieldName === 'user.branch_assignment');
  expect(branchLog).toMatchObject({
    companyId: companyA,
    userId: 'emp-a',
    oldValue: expect.objectContaining({ managerId: null }),
    newValue: expect.objectContaining({ managerId: 'emp-a' }),
  });
  expect(branchLog?.reason).toContain('Sucursal Norte');
  expect(memberLog).toMatchObject({
    companyId: companyA,
    userId: 'emp-a',
    oldValue: { userId: 'emp-a', companyId: companyA, branchId: branchA2, role: 'EMPLEADO' },
    newValue: { userId: 'emp-a', companyId: companyA, branchId: branchA1, role: 'GERENTE', channel: 'WEB_JOIN' },
  });
  expect(memberLog?.reason).toContain('GERENTE');
});

it('is idempotent on repeated acceptance and emits zero duplicate audit events', async () => {
  state.sessionId = 'unassigned';
  const first = await join({ email: 'unassigned@example.test', inviteToken: mgrToken });
  expect(first.status).toBe(200);
  expect((await first.json()).data.replayed).toBe(false);
  expect(await readLogs()).toHaveLength(2);

  const second = await join({ email: 'unassigned@example.test', inviteToken: mgrToken });
  expect(second.status).toBe(200);
  expect((await second.json()).data.replayed).toBe(true);
  expect(await readLogs()).toHaveLength(2);
});

it('rolls back both user membership and branch managerId when audit persistence fails, and succeeds on retry', async () => {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION reject_join_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic join audit failure'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER fail_join_audit BEFORE INSERT ON config_change_logs
    FOR EACH ROW EXECUTE FUNCTION reject_join_audit()
  `);

  state.sessionId = 'unassigned';
  const userBefore = await readUser('unassigned');
  const branchBefore = await readBranch(branchA1);

  const failed = await join({ email: userBefore.email, inviteToken: mgrToken });
  expect(failed.status).toBe(500);
  expect(await readUser('unassigned')).toEqual(userBefore);
  expect(await readBranch(branchA1)).toEqual(branchBefore);
  expect(await readLogs()).toHaveLength(0);

  await db.execute(sql`DROP TRIGGER fail_join_audit ON config_change_logs`);
  const retried = await join({ email: userBefore.email, inviteToken: mgrToken });
  expect(retried.status).toBe(200);
  expect(await readUser('unassigned')).toMatchObject({ companyId: companyA, branchId: branchA1, role: 'GERENTE' });
  expect((await readBranch(branchA1)).managerId).toBe('unassigned');
  expect(await readLogs()).toHaveLength(2);
});

it('records real created actor and audit trail for new-account web signup', async () => {
  const res = await join({ name: 'Nueva Persona', email: 'nueva@example.test', password: 'Fixture-password-2026!', inviteToken: empToken });
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.data).toMatchObject({ userId: 'created-subject-1', existing: false, role: 'EMPLEADO', replayed: false });
  expect(await readUser('created-subject-1')).toMatchObject({ companyId: companyA, branchId: branchA1, role: 'EMPLEADO', emailVerified: false });

  const logs = await readLogs();
  expect(logs).toHaveLength(1);
  expect(logs[0]).toMatchObject({
    companyId: companyA,
    userId: 'created-subject-1',
    fieldName: 'user.branch_assignment',
    newValue: { userId: 'created-subject-1', companyId: companyA, branchId: branchA1, role: 'EMPLEADO', channel: 'WEB_JOIN' },
  });
  expect(logs[0].reason).not.toContain(empToken);
});

it('serializes concurrent acceptances for the same user without duplicating audit events', async () => {
  state.sessionId = 'unassigned';
  const [r1, r2] = await Promise.all([
    join({ email: 'unassigned@example.test', inviteToken: mgrToken }),
    join({ email: 'unassigned@example.test', inviteToken: mgrToken }),
  ]);
  expect(r1.status).toBe(200);
  expect(r2.status).toBe(200);
  const bodies = await Promise.all([r1.json(), r2.json()]);
  expect(bodies.map((b) => b.data.replayed).sort()).toEqual([false, true]);
  expect(await readLogs()).toHaveLength(2);
});
