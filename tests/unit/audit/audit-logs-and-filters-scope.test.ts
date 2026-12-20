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
    companyId: string | null;
    branchId: string | null;
  } | null,
  close: async () => {},
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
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

import { db } from '@/lib/db';
import { branches, companies, incidents, users, workflowInstances, workflowTemplates } from '@/lib/db/schema';
import { GET as getAuditLogs } from '@/app/api/audit/logs/route';
import { GET as getAuditFilters } from '@/app/api/audit/filters/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';
const tplA = 'dddddddd-0000-4000-8000-000000000001';
const instA1 = 'eeeeeeee-0000-4000-8000-000000000001';
const incA1 = 'ffffffff-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [companies, branches, users, workflowTemplates, workflowInstances, incidents]) {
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
  await db.execute(sql`TRUNCATE incidents, workflow_instances, workflow_templates, users, branches, companies`);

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
  ]);
  await db.insert(workflowTemplates).values({
    id: tplA,
    companyId: companyA,
    name: 'Checklist A1',
    category: 'OPERACIONES',
    steps: [],
  });
  await db.insert(workflowInstances).values({
    id: instA1,
    workflowTemplateId: tplA,
    branchId: branchA1,
    assigneeId: 'emp-a1',
    status: 'COMPLETED',
    createdAt: new Date(),
  });
  await db.insert(incidents).values({
    id: incA1,
    instanceId: instA1,
    branchId: branchA1,
    severity: 'HIGH',
    status: 'DETECTED',
    title: 'Incidente A1',
    detectedBy: 'emp-a1',
    createdAt: new Date(),
  });
});

it('blocks EMPLEADO from reading /api/audit/logs and /api/audit/filters', async () => {
  state.user = { id: 'emp-a1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };

  expect((await getAuditLogs(new NextRequest('http://test/api/audit/logs'))).status).toBe(403);
  expect((await getAuditFilters()).status).toBe(403);
});

it('scopes GERENTE A2 to branch A2 on /api/audit/logs and /api/audit/filters and rejects foreign branchId', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };

  const defaultLogs = await getAuditLogs(new NextRequest('http://test/api/audit/logs'));
  expect(defaultLogs.status).toBe(200);
  expect((await defaultLogs.json()).data).toEqual([]);

  const foreignBranchLogs = await getAuditLogs(new NextRequest(`http://test/api/audit/logs?branchId=${branchA1}`));
  expect(foreignBranchLogs.status).toBe(403);

  const filtersRes = await getAuditFilters();
  expect(filtersRes.status).toBe(200);
  const filters = await filtersRes.json();
  expect(filters.branches.map((b: { id: string }) => b.id)).toEqual([branchA2]);
  expect(filters.users.map((u: { id: string }) => u.id)).toEqual(['gerente-a2']);

  // OWNER_A sees all Company A logs and gets 404 for foreign-company branchId
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };
  const ownerLogs = await getAuditLogs(new NextRequest('http://test/api/audit/logs'));
  expect(ownerLogs.status).toBe(200);
  expect((await ownerLogs.json()).data.length).toBe(2);

  const foreignTenantBranch = await getAuditLogs(new NextRequest(`http://test/api/audit/logs?branchId=${branchB1}`));
  expect([400, 403, 404]).toContain(foreignTenantBranch.status);
});
