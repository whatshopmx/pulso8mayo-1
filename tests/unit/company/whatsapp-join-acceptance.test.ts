import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { eq, sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  sessionId: null as string | null,
  inngestEvents: [] as Array<Record<string, unknown>>,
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
        const { db } = await import('@/lib/db');
        const { users } = await import('@/lib/db/schema');
        await db.insert(users).values({
          id: 'web-created-user',
          email: body.email,
          name: body.name,
          role: 'EMPLEADO',
          emailVerified: false,
        });
        return { user: { id: 'web-created-user' } };
      },
    },
  },
}));

vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: vi.fn(async (event: Record<string, unknown>) => {
      state.inngestEvents.push(event);
      return { ids: ['evt-1'] };
    }),
  },
}));

import { db } from '@/lib/db';
import {
  branches,
  companies,
  configChangeLogs,
  users,
  whatsappConversationStates,
  whatsappMessages,
} from '@/lib/db/schema';
import { POST as webJoinPOST } from '@/app/api/join/route';
import { POST as webhookPOST } from '@/app/api/whatsapp/webhook/[token]/route';
import * as legacyWebhookRoute from '@/app/api/whatsapp/webhook/route';
import { registerHandler } from '@/lib/whatsapp/handlers/register-handler';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchInactive = 'cccccccc-0000-4000-8000-000000000002';
const empToken = 'dddddddd-0000-4000-8000-000000000001';
const mgrToken = 'dddddddd-0000-4000-8000-000000000002';
const inactiveToken = 'dddddddd-0000-4000-8000-000000000003';

beforeAll(async () => {
  for (const table of [
    companies,
    users,
    branches,
    configChangeLogs,
    whatsappConversationStates,
    whatsappMessages,
  ]) {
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
  state.inngestEvents = [];
  process.env.WHAPI_WEBHOOK_TOKEN = 'valid-synthetic-webhook-token-2026';

  await db.execute(sql`DROP TRIGGER IF EXISTS fail_wa_join_audit ON config_change_logs`);
  await db.execute(sql`DROP FUNCTION IF EXISTS reject_wa_join_audit()`);
  await db.execute(
    sql`TRUNCATE whatsapp_messages, whatsapp_conversation_states, config_change_logs, users, branches, companies`,
  );

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal Centro', inviteToken: empToken, managerInviteToken: mgrToken, active: true },
    { id: branchInactive, companyId: companyA, name: 'Sucursal Cerrada', inviteToken: inactiveToken, active: false },
  ]);
  await db.insert(users).values([
    { id: 'wa-emp', email: 'wa-emp@example.test', name: 'Empleado WA', role: 'EMPLEADO', companyId: null, branchId: null, whatsappPhone: '5215511112222', emailVerified: false },
    { id: 'wa-owner', email: 'wa-owner@example.test', name: 'Owner WA', role: 'OWNER', companyId: companyA, branchId: null, whatsappPhone: '5215522223333', emailVerified: true },
    { id: 'wa-foreign', email: 'wa-foreign@example.test', name: 'Foreign WA', role: 'EMPLEADO', companyId: companyB, branchId: null, whatsappPhone: '5215533334444', emailVerified: true },
    { id: 'dup-1', email: 'dup1@example.test', name: 'Dup 1', role: 'EMPLEADO', companyId: null, branchId: null, phone: '5215544445555', emailVerified: false },
    { id: 'dup-2', email: 'dup2@example.test', name: 'Dup 2', role: 'EMPLEADO', companyId: null, branchId: null, whatsappPhone: '5215544445555', emailVerified: false },
    { id: 'web-user', email: 'web-user@example.test', name: 'Web User', role: 'EMPLEADO', companyId: null, branchId: null, whatsappPhone: null, emailVerified: false },
  ]);
});

const readUser = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];
const readBranch = async (id: string) => (await db.select().from(branches).where(eq(branches.id, id)))[0];
const readLogs = async () => db.select().from(configChangeLogs);

it('authenticates WhatsApp webhook provenance via timing-safe path token and disables unauthenticated POST', async () => {
  expect('POST' in legacyWebhookRoute).toBe(false);

  const reqBad = new NextRequest('http://test/api/whatsapp/webhook/wrong-token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ id: 'msg-1', from_me: false, type: 'text', chat_id: '5215511112222@s.whatsapp.net', timestamp: 1 }] }),
  });
  const badRes = await webhookPOST(reqBad, { params: Promise.resolve({ token: 'wrong-token' }) });
  expect(badRes.status).toBe(404);
  expect(state.inngestEvents).toHaveLength(0);

  const reqGood = new NextRequest('http://test/api/whatsapp/webhook/valid-synthetic-webhook-token-2026', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ id: 'msg-2', from_me: false, type: 'text', chat_id: '5215511112222@s.whatsapp.net', timestamp: 2 }] }),
  });
  const goodRes = await webhookPOST(reqGood, { params: Promise.resolve({ token: 'valid-synthetic-webhook-token-2026' }) });
  expect(goodRes.status).toBe(200);
  expect(state.inngestEvents).toHaveLength(1);
  expect(state.inngestEvents[0]).toMatchObject({ id: 'msg-2' });
});

it('does not trust or persist phone supplied by web /api/join form or query', async () => {
  state.sessionId = 'web-user';
  const res = await webJoinPOST(
    new NextRequest('http://test/api/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'web-user@example.test', inviteToken: empToken, phone: '5215599998888' }),
    }),
  );
  expect(res.status).toBe(200);
  expect((await readUser('web-user')).whatsappPhone).toBeNull();

  state.sessionId = null;
  const signupRes = await webJoinPOST(
    new NextRequest('http://test/api/join', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Nuevo', email: 'nuevo-web@example.test', password: 'Fixture-password-2026!', inviteToken: empToken, phone: '5215599997777' }),
    }),
  );
  expect(signupRes.status).toBe(200);
  expect((await readUser('web-created-user')).whatsappPhone).toBeNull();
});

it('rejects ambiguous phone ownership in WhatsApp invite acceptance fail-closed', async () => {
  const before1 = await readUser('dup-1');
  const before2 = await readUser('dup-2');
  const result = await registerHandler.processInviteToken('5215544445555', empToken, 'https://app.example.test');
  expect(result.success).toBe(false);
  expect(await readUser('dup-1')).toEqual(before1);
  expect(await readUser('dup-2')).toEqual(before2);
  expect(await readLogs()).toHaveLength(0);
});

it('rejects inactive branch, cross-company transfer, and privileged OWNER via WhatsApp without mutating DB', async () => {
  const empBefore = await readUser('wa-emp');
  expect((await registerHandler.processInviteToken('5215511112222', inactiveToken, 'https://app.example.test')).success).toBe(false);
  expect(await readUser('wa-emp')).toEqual(empBefore);

  const foreignBefore = await readUser('wa-foreign');
  expect((await registerHandler.processInviteToken('5215533334444', empToken, 'https://app.example.test')).success).toBe(false);
  expect(await readUser('wa-foreign')).toEqual(foreignBefore);

  const ownerBefore = await readUser('wa-owner');
  expect((await registerHandler.processInviteToken('5215522223333', mgrToken, 'https://app.example.test')).success).toBe(false);
  expect(await readUser('wa-owner')).toEqual(ownerBefore);
  expect((await readBranch(branchA1)).managerId).toBeNull();
  expect(await readLogs()).toHaveLength(0);
});

it('accepts WhatsApp manager invite atomically with audit trail, rollback/retry, and idempotent replay', async () => {
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION reject_wa_join_audit() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic wa audit failure'; END $$
  `);
  await db.execute(sql`
    CREATE TRIGGER fail_wa_join_audit BEFORE INSERT ON config_change_logs
    FOR EACH ROW EXECUTE FUNCTION reject_wa_join_audit()
  `);

  const beforeUser = await readUser('wa-emp');
  const beforeBranch = await readBranch(branchA1);
  const failed = await registerHandler.processInviteToken('5215511112222', mgrToken, 'https://app.example.test');
  expect(failed.success).toBe(false);
  expect(await readUser('wa-emp')).toEqual(beforeUser);
  expect(await readBranch(branchA1)).toEqual(beforeBranch);
  expect(await readLogs()).toHaveLength(0);

  await db.execute(sql`DROP TRIGGER fail_wa_join_audit ON config_change_logs`);
  const ok = await registerHandler.processInviteToken('5215511112222', mgrToken, 'https://app.example.test');
  expect(ok.success).toBe(true);
  expect(await readUser('wa-emp')).toMatchObject({ companyId: companyA, branchId: branchA1, role: 'GERENTE', whatsappPhone: '5215511112222' });
  expect((await readBranch(branchA1)).managerId).toBe('wa-emp');

  const logs = await readLogs();
  expect(logs).toHaveLength(2);
  expect(JSON.stringify(logs)).not.toContain(mgrToken);
  expect(logs.find((l) => l.fieldName === 'user.branch_assignment')).toMatchObject({
    companyId: companyA,
    userId: 'wa-emp',
    newValue: expect.objectContaining({ channel: 'WHATSAPP_JOIN', role: 'GERENTE' }),
  });
  expect(logs.find((l) => l.fieldName === `branch:${branchA1}:UPDATE`)).toMatchObject({
    companyId: companyA,
    userId: 'wa-emp',
    newValue: expect.objectContaining({ managerId: 'wa-emp' }),
  });

  // Idempotent replay produces zero additional audit events
  const replay = await registerHandler.processInviteToken('5215511112222', mgrToken, 'https://app.example.test');
  expect(replay.success).toBe(true);
  expect(await readLogs()).toHaveLength(2);
});

it('separates web account signup from verified WhatsApp phone binding for unknown numbers', async () => {
  const result = await registerHandler.processInviteToken('5215588889999', empToken, 'https://app.example.test');
  expect(result.success).toBe(true);
  expect(result.joinUrl).toBe(`https://app.example.test/join/${empToken}`);
  expect(result.joinUrl).not.toContain('phone=');

  const states = await db.select().from(whatsappConversationStates);
  expect(states).toHaveLength(1);
  expect(JSON.stringify(states[0].context)).not.toContain(empToken);
});
