import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';
const state = vi.hoisted(() => ({ sessionId: null as string | null, signups: 0, close: async () => {} }));
vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite'), { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite(); state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});
vi.mock('@/lib/auth', () => ({ auth: { api: {
  getSession: async () => state.sessionId ? { user: { id: state.sessionId } } : null,
  signUpEmail: async ({ body }: { body: { email: string; name: string } }) => {
    state.signups++;
    const { db } = await import('@/lib/db'), { users } = await import('@/lib/db/schema');
    await db.insert(users).values({ id: 'created-subject', email: body.email, name: body.name, emailVerified: false });
    return { user: { id: 'created-subject' } };
  },
} } }));
import { db } from '@/lib/db';
import { users, branches, companies, configChangeLogs } from '@/lib/db/schema';
import { POST } from '@/app/api/join/route';
const companyA = 'aaaaaaaa-0000-4000-8000-000000000001', companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchId = 'cccccccc-0000-4000-8000-000000000001', token = 'dddddddd-0000-4000-8000-000000000001';
beforeAll(async () => {
  for (const table of [companies, users, branches, configChangeLogs]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const raw = column.getSQLType(), type = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw) ? raw : 'text';
      const def = column.name === 'id' && type === 'uuid' ? ' DEFAULT gen_random_uuid()' : '';
      return `"${column.name}" ${type}${column.name === 'id' ? ' PRIMARY KEY' : ''}${def}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`));
  }
}, 60_000);
afterAll(() => state.close());
beforeEach(async () => {
  vi.restoreAllMocks(); vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {});
  state.sessionId = null; state.signups = 0;
  await db.execute(sql`TRUNCATE config_change_logs,users,branches,companies`);
  await db.insert(companies).values([{ id: companyA, name: 'Empresa A' }, { id: companyB, name: 'Empresa B' }]);
  await db.insert(branches).values({ id: branchId, companyId: companyA, name: 'Invitada', inviteToken: token, active: true });
  await db.insert(users).values([
    { id: 'victim', email: 'victim@example.test', companyId: companyB, role: 'OWNER', emailVerified: false },
    { id: 'invitee', email: 'invitee@example.test', role: 'EMPLEADO', emailVerified: false },
    { id: 'verified', email: 'verified@example.test', role: 'EMPLEADO', emailVerified: true },
  ]);
});
const join = (email: string, inviteToken = token) => POST(new NextRequest('http://test/api/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Nombre recibido', email, password: 'Fixture-password-2026!', inviteToken }) }));
const user = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
it('rejects an anonymous request targeting an existing account without changing the subject', async () => {
  const before = await user('victim'); expect((await join(before.email)).status).toBe(401);
  expect(await user('victim')).toEqual(before); expect(state.signups).toBe(0);
});
it('rejects a different authenticated principal targeting another email', async () => {
  state.sessionId = 'invitee'; const before = await user('victim');
  expect((await join(before.email)).status).toBe(403); expect(await user('victim')).toEqual(before);
});
it('allows the authenticated account to accept without falsely verifying its email', async () => {
  state.sessionId = 'invitee'; expect((await join('invitee@example.test')).status).toBe(200);
  expect(await user('invitee')).toMatchObject({ companyId: companyA, branchId, role: 'EMPLEADO', emailVerified: false });
});
it('keeps new-account email verification under the Auth provider', async () => {
  expect((await join('new@example.test')).status).toBe(200); expect(state.signups).toBe(1);
  expect(await user('created-subject')).toMatchObject({ companyId: companyA, branchId, emailVerified: false });
});
it('preserves a verified account state', async () => {
  state.sessionId = 'verified'; expect((await join('verified@example.test')).status).toBe(200);
  expect((await user('verified')).emailVerified).toBe(true);
});
it('does not echo malformed invitation material in a public error', async () => {
  const response = await join('invitee@example.test', 'PRIVATE-INVITATION-MATERIAL');
  expect(response.status).toBe(400); expect(JSON.stringify(await response.json())).not.toContain('PRIVATE-INVITATION-MATERIAL');
});
it('matches existing account email case-insensitively and rejects anonymous or foreign principals', async () => {
  const before = await user('victim');
  expect((await join('  VICTIM@EXAMPLE.TEST  ')).status).toBe(401);
  state.sessionId = 'invitee';
  expect((await join('VICTIM@example.test')).status).toBe(403);
  expect(await user('victim')).toEqual(before); expect(state.signups).toBe(0);
});
it('rejects an authenticated principal attempting to register a different new email', async () => {
  state.sessionId = 'invitee';
  expect((await join('brand-new@example.test')).status).toBe(403);
  expect(state.signups).toBe(0);
});
it('allows an authenticated account to accept without password or repeated email while keeping emailVerified false', async () => {
  state.sessionId = 'invitee';
  const response = await POST(new NextRequest('http://test/api/join', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Invitee Actualizado', inviteToken: token }),
  }));
  expect(response.status).toBe(200);
  expect(await user('invitee')).toMatchObject({ companyId: companyA, branchId, role: 'EMPLEADO', emailVerified: false, name: 'Invitee Actualizado' });
});
