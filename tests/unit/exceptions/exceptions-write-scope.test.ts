import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: {
    id: 'owner-a',
    role: 'OWNER',
    companyId: 'aaaaaaaa-0000-4000-8000-000000000001',
    branchId: null as string | null,
  },
  inngestEvents: [] as unknown[],
  raiseCalls: [] as unknown[],
  assignCalls: [] as unknown[],
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

vi.mock('@/lib/rbac/abac', async () => {
  const { ApiError } = await import('@/lib/api/error');
  const { hasPermission } = await import('@/lib/permissions');
  return {
    requirePermissionApi: async (resource: string, action: string) => {
      if (!hasPermission(state.user.role as never, resource as never, action as never)) {
        throw ApiError.forbidden('Sin permiso');
      }
      return {
        user: state.user,
        ctx: {
          userId: state.user.id,
          userRole: state.user.role,
          userCompanyId: state.user.companyId,
          userBranchId: state.user.branchId,
        },
      };
    },
  };
});

vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: async (event: unknown) => {
      state.inngestEvents.push(event);
    },
  },
}));

vi.mock('@/lib/services/exception-service', () => ({
  ExceptionService: {
    list: async () => [],
    listOpen: async () => [],
    raise: async (input: unknown) => {
      state.raiseCalls.push(input);
      return { id: 'exc-new', ...(input as Record<string, unknown>) };
    },
    assign: async (id: string, companyId: string, ownerId: string) => {
      state.assignCalls.push({ id, companyId, ownerId });
      return { id, companyId, ownerId, status: 'ASSIGNED' };
    },
  },
}));

import { db } from '@/lib/db';
import { branches, companies, exceptions, users } from '@/lib/db/schema';
import { GET as listExceptions, POST as createException } from '@/app/api/exceptions/route';
import { POST as syncExceptions } from '@/app/api/exceptions/sync/route';
import { POST as assignException } from '@/app/api/exceptions/[id]/assign/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';
const excA2 = 'dddddddd-0000-4000-8000-000000000002';

beforeAll(async () => {
  for (const table of [companies, branches, users, exceptions]) {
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
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };
  state.inngestEvents = [];
  state.raiseCalls = [];
  state.assignCalls = [];
  await db.execute(sql`TRUNCATE exceptions, users, branches, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true },
    { id: branchA2, companyId: companyA, name: 'Sucursal A2', active: true },
    { id: branchB1, companyId: companyB, name: 'Sucursal B1', active: true },
  ]);
  await db.insert(users).values([
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA, branchId: null },
    { id: 'gerente-a2', email: 'gerente-a2@example.test', name: 'Gerente A2', role: 'GERENTE', companyId: companyA, branchId: branchA2 },
    { id: 'emp-a1', email: 'emp-a1@example.test', name: 'Emp A1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 },
    { id: 'emp-a2', email: 'emp-a2@example.test', name: 'Emp A2', role: 'EMPLEADO', companyId: companyA, branchId: branchA2 },
    { id: 'owner-b', email: 'owner-b@example.test', name: 'Owner B', role: 'OWNER', companyId: companyB, branchId: null },
  ]);
  await db.insert(exceptions).values({
    id: excA2,
    companyId: companyA,
    branchId: branchA2,
    domain: 'operacion',
    qsrCategory: 'INOCUIDAD',
    severity: 'high',
    status: 'OPEN',
    subjectType: 'incident',
    subjectId: 'inc-a2',
    reason: 'Temperatura fuera de rango',
  });
});

const validRaise = (overrides: Record<string, unknown> = {}) => ({
  branchId: branchA1,
  domain: 'operacion',
  qsrCategory: 'INOCUIDAD',
  severity: 'high',
  subjectType: 'incident',
  subjectId: 'inc-1',
  reason: 'Falla de limpieza',
  ...overrides,
});

it('blocks GERENTE A2 from raising/listing/syncing exceptions for branch A1 or assigning users from branch A1', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };

  expect((await listExceptions(new NextRequest(`http://test/api/exceptions?branchId=${branchA1}`))).status).toBe(403);

  expect(
    (
      await createException(
        new NextRequest('http://test/api/exceptions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validRaise({ branchId: branchA1 })),
        }),
      )
    ).status,
  ).toBe(403);

  expect(
    (
      await syncExceptions(
        new NextRequest('http://test/api/exceptions/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ branchId: branchA1 }),
        }),
      )
    ).status,
  ).toBe(403);

  expect(
    (
      await assignException(
        new NextRequest(`http://test/api/exceptions/${excA2}/assign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ownerId: 'emp-a1' }),
        }),
        { params: Promise.resolve({ id: excA2 }) },
      )
    ).status,
  ).toBe(403);

  expect(state.raiseCalls).toHaveLength(0);
  expect(state.inngestEvents).toHaveLength(0);
  expect(state.assignCalls).toHaveLength(0);
});

it('blocks OWNER_A from referencing foreign-company branchId or ownerId on raise/sync/assign', async () => {
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };

  const foreignBranchRaise = await createException(
    new NextRequest('http://test/api/exceptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validRaise({ branchId: branchB1 })),
    }),
  );
  expect([400, 403, 404]).toContain(foreignBranchRaise.status);

  const foreignOwnerRaise = await createException(
    new NextRequest('http://test/api/exceptions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validRaise({ branchId: branchA1, ownerId: 'owner-b' })),
    }),
  );
  expect(foreignOwnerRaise.status).toBe(400);

  const foreignBranchSync = await syncExceptions(
    new NextRequest('http://test/api/exceptions/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ branchId: branchB1 }),
    }),
  );
  expect([400, 403, 404]).toContain(foreignBranchSync.status);

  const foreignAssign = await assignException(
    new NextRequest(`http://test/api/exceptions/${excA2}/assign`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ownerId: 'owner-b' }),
    }),
    { params: Promise.resolve({ id: excA2 }) },
  );
  expect(foreignAssign.status).toBe(400);
});

it('allows GERENTE A2 to raise, sync, and assign within branch A2', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };

  expect(
    (
      await createException(
        new NextRequest('http://test/api/exceptions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validRaise({ branchId: null, ownerId: 'emp-a2' })),
        }),
      )
    ).status,
  ).toBe(201);
  // Pinned to branchA2 even when branchId was omitted
  expect((state.raiseCalls[0] as { branchId: string }).branchId).toBe(branchA2);

  expect(
    (
      await syncExceptions(
        new NextRequest('http://test/api/exceptions/sync', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        }),
      )
    ).status,
  ).toBe(200);
  expect((state.inngestEvents[0] as { data: { branchId: string } }).data.branchId).toBe(branchA2);

  expect(
    (
      await assignException(
        new NextRequest(`http://test/api/exceptions/${excA2}/assign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ownerId: 'emp-a2' }),
        }),
        { params: Promise.resolve({ id: excA2 }) },
      )
    ).status,
  ).toBe(200);
});
