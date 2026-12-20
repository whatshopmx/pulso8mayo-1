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
  } as {
    id: string;
    role: string;
    companyId: string;
    branchId: string | null;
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

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      getSession: async () => (state.user ? { user: state.user } : null),
    },
  },
}));

vi.mock('@/lib/tenant-context', () => ({
  requireTenant: async () => {
    if (!state.user?.companyId) throw new Error('No tenant');
    return { id: state.user.companyId };
  },
}));

vi.mock('@/lib/services/notification-dispatcher', () => ({
  NotificationDispatcher: {
    sendNotification: async () => {},
  },
}));

import { db } from '@/lib/db';
import { branches, companies, shiftApprovals, users } from '@/lib/db/schema';
import {
  GET as getApprovals,
  POST as createApproval,
  PATCH as decideApproval,
  DELETE as cancelApproval,
} from '@/app/api/approvals/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';
const apprEmpA1 = 'dddddddd-0000-4000-8000-000000000001';
const apprGerA1 = 'dddddddd-0000-4000-8000-000000000002';

beforeAll(async () => {
  for (const table of [companies, branches, users, shiftApprovals]) {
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
  await db.execute(sql`TRUNCATE shift_approvals, users, branches, companies`);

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
    { id: 'gerente-a1', email: 'gerente-a1@example.test', name: 'Gerente A1', role: 'GERENTE', companyId: companyA, branchId: branchA1 },
    { id: 'gerente-a2', email: 'gerente-a2@example.test', name: 'Gerente A2', role: 'GERENTE', companyId: companyA, branchId: branchA2 },
    { id: 'emp-a1', email: 'emp-a1@example.test', name: 'Emp A1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 },
    { id: 'ro-a1', email: 'ro-a1@example.test', name: 'Readonly A1', role: 'READONLY', companyId: companyA, branchId: branchA1 },
  ]);
  await db.insert(shiftApprovals).values([
    {
      id: apprEmpA1,
      companyId: companyA,
      branchId: branchA1,
      approvalType: 'OVERTIME',
      requestedBy: 'emp-a1',
      requestedFor: 'emp-a1',
      title: 'Horas extra Emp A1',
      status: 'PENDING',
    },
    {
      id: apprGerA1,
      companyId: companyA,
      branchId: branchA1,
      approvalType: 'OVERTIME',
      requestedBy: 'gerente-a1',
      requestedFor: 'gerente-a1',
      title: 'Horas extra Gerente A1',
      status: 'PENDING',
    },
  ]);
});

it('blocks EMPLEADO from self-approving, reading branch/peer approvals, and blocks READONLY from mutating', async () => {
  state.user = { id: 'emp-a1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };

  expect((await getApprovals(new NextRequest(`http://test/api/approvals?branchId=${branchA1}`))).status).toBe(403);
  expect((await getApprovals(new NextRequest('http://test/api/approvals?userId=gerente-a1'))).status).toBe(403);
  expect(
    (
      await decideApproval(
        new NextRequest(`http://test/api/approvals?id=${apprEmpA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED' }),
        }),
      )
    ).status,
  ).toBe(403);

  state.user = { id: 'ro-a1', role: 'READONLY', companyId: companyA, branchId: branchA1 };
  expect(
    (
      await createApproval(
        new NextRequest('http://test/api/approvals', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ branchId: branchA1, approvalType: 'OVERTIME', title: 'RO' }),
        }),
      )
    ).status,
  ).toBe(403);
  expect((await cancelApproval(new NextRequest(`http://test/api/approvals?id=${apprEmpA1}`, { method: 'DELETE' }))).status).toBe(403);
});

it('enforces SoD on GERENTE self-approval, blocks cross-branch GERENTE A2, and prevents double-decision (409)', async () => {
  // GERENTE A1 cannot self-approve their own request (SoD -> 403)
  state.user = { id: 'gerente-a1', role: 'GERENTE', companyId: companyA, branchId: branchA1 };
  expect(
    (
      await decideApproval(
        new NextRequest(`http://test/api/approvals?id=${apprGerA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED' }),
        }),
      )
    ).status,
  ).toBe(403);

  // GERENTE A2 cannot list or decide Branch A1 approvals (403)
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };
  expect((await getApprovals(new NextRequest(`http://test/api/approvals?branchId=${branchA1}`))).status).toBe(403);
  expect(
    (
      await decideApproval(
        new NextRequest(`http://test/api/approvals?id=${apprEmpA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED' }),
        }),
      )
    ).status,
  ).toBe(403);

  // GERENTE A1 CAN approve emp-a1's request (200), and a second attempt returns 409
  state.user = { id: 'gerente-a1', role: 'GERENTE', companyId: companyA, branchId: branchA1 };
  expect(
    (
      await decideApproval(
        new NextRequest(`http://test/api/approvals?id=${apprEmpA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'APPROVED' }),
        }),
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await decideApproval(
        new NextRequest(`http://test/api/approvals?id=${apprEmpA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'REJECTED', rejectionReason: 'Duplicado' }),
        }),
      )
    ).status,
  ).toBe(409);
});
