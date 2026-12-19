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

vi.mock('@/lib/rbac/abac', async () => {
  const { ApiError } = await import('@/lib/api/error');
  const { hasPermission } = await import('@/lib/permissions');
  return {
    requirePermissionApi: async (resource: string, action: string) => {
      if (!state.user) throw ApiError.unauthorized();
      if (!hasPermission(state.user.role as never, resource as never, action as never)) {
        throw ApiError.forbidden('Sin permiso para gestionar programaciones');
      }
      return { user: state.user };
    },
  };
});

import { db } from '@/lib/db';
import { branches, companies, users, workflowSchedules, workflowTemplates } from '@/lib/db/schema';
import { GET as listSchedules, POST as createSchedule } from '@/app/api/workflows/schedules/route';
import {
  GET as getSchedule,
  PATCH as patchSchedule,
  DELETE as deleteSchedule,
} from '@/app/api/workflows/schedules/[id]/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';
const tplA = 'dddddddd-0000-4000-8000-000000000001';
const schedA = 'eeeeeeee-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [companies, branches, users, workflowTemplates, workflowSchedules]) {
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
  await db.execute(sql`TRUNCATE workflow_schedules, workflow_templates, users, branches, companies`);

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
    { id: 'owner-b', email: 'owner-b@example.test', name: 'Owner B', role: 'OWNER', companyId: companyB, branchId: null },
  ]);
  await db.insert(workflowTemplates).values({
    id: tplA,
    companyId: companyA,
    name: 'Apertura A',
    category: 'OPERACIONES',
    steps: [],
  });
  await db.insert(workflowSchedules).values({
    id: schedA,
    templateId: tplA,
    branchId: branchA1,
    assignmentType: 'BRANCH',
    frequency: 'DAILY',
    timeOfDay: '07:00',
    startDate: new Date(),
    title: 'Rutina A1',
    priority: 'MEDIUM',
    isActive: true,
    createdBy: 'owner-a',
  });
});

const validCreatePayload = () => ({
  templateId: tplA,
  branchId: branchA1,
  assignmentType: 'USER',
  assignedUserId: 'emp-a1',
  frequency: 'DAILY',
  timeOfDay: '08:00',
  startDate: new Date().toISOString(),
  title: 'Nueva Rutina A1',
  priority: 'HIGH',
});

it('blocks EMPLEADO/READONLY from creating, updating, or deleting schedules', async () => {
  for (const role of ['EMPLEADO', 'READONLY']) {
    state.user = { id: 'emp-a1', role, companyId: companyA, branchId: branchA1 };
    const createRes = await createSchedule(
      new NextRequest('http://test/api/workflows/schedules', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validCreatePayload()),
      }),
    );
    expect(createRes.status).toBe(403);

    const patchRes = await patchSchedule(
      new NextRequest(`http://test/api/workflows/schedules/${schedA}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Hackeado' }),
      }),
      { params: Promise.resolve({ id: schedA }) },
    );
    expect(patchRes.status).toBe(403);

    const delRes = await deleteSchedule(
      new NextRequest(`http://test/api/workflows/schedules/${schedA}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: schedA }) },
    );
    expect(delRes.status).toBe(403);
  }
  expect(await db.select().from(workflowSchedules)).toHaveLength(1);
});

it('blocks GERENTE of branch A2 from listing, creating, reading, patching, or deleting schedules of branch A1', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };

  expect((await listSchedules(new NextRequest(`http://test/api/workflows/schedules?branchId=${branchA1}`))).status).toBe(403);
  expect(
    (
      await createSchedule(
        new NextRequest('http://test/api/workflows/schedules', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(validCreatePayload()),
        }),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await getSchedule(new NextRequest(`http://test/api/workflows/schedules/${schedA}`), {
        params: Promise.resolve({ id: schedA }),
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await patchSchedule(
        new NextRequest(`http://test/api/workflows/schedules/${schedA}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Ajeno' }),
        }),
        { params: Promise.resolve({ id: schedA }) },
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await deleteSchedule(new NextRequest(`http://test/api/workflows/schedules/${schedA}`, { method: 'DELETE' }), {
        params: Promise.resolve({ id: schedA }),
      })
    ).status,
  ).toBe(403);
});

it('isolates schedules across companies (OWNER_B cannot read, create against, patch, or delete Company A schedules)', async () => {
  state.user = { id: 'owner-b', role: 'OWNER', companyId: companyB, branchId: null };

  const listRes = await listSchedules(new NextRequest(`http://test/api/workflows/schedules?branchId=${branchA1}`));
  expect([400, 403, 404]).toContain(listRes.status);

  const createForeignTpl = await createSchedule(
    new NextRequest('http://test/api/workflows/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...validCreatePayload(), branchId: branchB1, assignmentType: 'MANUAL', assignedUserId: undefined }),
    }),
  );
  expect(createForeignTpl.status).toBe(404);

  const getRes = await getSchedule(new NextRequest(`http://test/api/workflows/schedules/${schedA}`), {
    params: Promise.resolve({ id: schedA }),
  });
  expect([400, 403, 404]).toContain(getRes.status);

  const delRes = await deleteSchedule(new NextRequest(`http://test/api/workflows/schedules/${schedA}`, { method: 'DELETE' }), {
    params: Promise.resolve({ id: schedA }),
  });
  expect([400, 403, 404]).toContain(delRes.status);
  expect(await db.select().from(workflowSchedules)).toHaveLength(1);
});

it('allows OWNER_A to list, create, update, and delete schedules within Company A', async () => {
  expect((await listSchedules(new NextRequest(`http://test/api/workflows/schedules?branchId=${branchA1}`))).status).toBe(200);
  const created = await createSchedule(
    new NextRequest('http://test/api/workflows/schedules', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validCreatePayload()),
    }),
  );
  expect(created.status).toBe(201);
  const newId = (await created.json()).data.id as string;

  expect(
    (
      await patchSchedule(
        new NextRequest(`http://test/api/workflows/schedules/${newId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Rutina Editada' }),
        }),
        { params: Promise.resolve({ id: newId }) },
      )
    ).status,
  ).toBe(200);

  expect(
    (
      await deleteSchedule(new NextRequest(`http://test/api/workflows/schedules/${newId}`, { method: 'DELETE' }), {
        params: Promise.resolve({ id: newId }),
      })
    ).status,
  ).toBe(200);
});
