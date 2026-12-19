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
        throw ApiError.forbidden('Sin permiso para operar workflows');
      }
      return { user: state.user };
    },
  };
});

import { db } from '@/lib/db';
import {
  branches,
  companies,
  users,
  workflowAssignments,
  workflowInstances,
  workflowSchedules,
  workflowTemplates,
} from '@/lib/db/schema';
import { POST as toggleSchedule } from '@/app/api/workflows/schedules/[id]/toggle/route';
import { GET as getScheduleStats } from '@/app/api/workflows/schedules/stats/route';
import { GET as getAssignment } from '@/app/api/workflows/assignments/[id]/route';
import { POST as reassignAssignment } from '@/app/api/workflows/assignments/[id]/reassign/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const tplA = 'dddddddd-0000-4000-8000-000000000001';
const schedA = 'eeeeeeee-0000-4000-8000-000000000001';
const instA = 'ffffffff-0000-4000-8000-000000000001';
const assignA = '11111111-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [
    companies,
    branches,
    users,
    workflowTemplates,
    workflowSchedules,
    workflowInstances,
    workflowAssignments,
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
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };
  await db.execute(
    sql`TRUNCATE workflow_assignments, workflow_instances, workflow_schedules, workflow_templates, users, branches, companies`,
  );

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true },
    { id: branchA2, companyId: companyA, name: 'Sucursal A2', active: true },
  ]);
  await db.insert(users).values([
    { id: 'owner-a', email: 'owner-a@example.test', name: 'Owner A', role: 'OWNER', companyId: companyA, branchId: null },
    { id: 'gerente-a2', email: 'gerente-a2@example.test', name: 'Gerente A2', role: 'GERENTE', companyId: companyA, branchId: branchA2 },
    { id: 'emp-a1', email: 'emp-a1@example.test', name: 'Emp A1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 },
    { id: 'emp-a1-other', email: 'emp-a1-other@example.test', name: 'Emp A1 Other', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 },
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
    assignmentType: 'MANUAL',
    frequency: 'DAILY',
    timeOfDay: '07:00',
    startDate: new Date(),
    title: 'Rutina A1',
    priority: 'MEDIUM',
    isActive: true,
    createdBy: 'owner-a',
  });
  await db.insert(workflowInstances).values({
    id: instA,
    workflowTemplateId: tplA,
    branchId: branchA1,
    assigneeId: 'emp-a1',
    status: 'PENDING',
  });
  await db.insert(workflowAssignments).values({
    id: assignA,
    instanceId: instA,
    scheduleId: schedA,
    assignedTo: 'emp-a1',
    assignedBy: 'owner-a',
    status: 'PENDING',
  });
});

it('blocks EMPLEADO/READONLY from toggling schedules or reassigning workflows, and blocks EMPLEADO from reading peer assignments', async () => {
  state.user = { id: 'emp-a1-other', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };

  expect(
    (
      await toggleSchedule(
        new NextRequest(`http://test/api/workflows/schedules/${schedA}/toggle`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        }),
        { params: Promise.resolve({ id: schedA }) },
      )
    ).status,
  ).toBe(403);

  expect(
    (
      await getAssignment(new NextRequest(`http://test/api/workflows/assignments/${assignA}`), {
        params: Promise.resolve({ id: assignA }),
      })
    ).status,
  ).toBe(403);

  expect(
    (
      await reassignAssignment(
        new NextRequest(`http://test/api/workflows/assignments/${assignA}/reassign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newUserId: 'emp-a1-other' }),
        }),
        { params: Promise.resolve({ id: assignA }) },
      )
    ).status,
  ).toBe(403);
});

it('blocks GERENTE of branch A2 from schedule stats/toggle and assignment read/reassign in branch A1', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };

  expect(
    (await getScheduleStats(new NextRequest(`http://test/api/workflows/schedules/stats?branchId=${branchA1}`))).status,
  ).toBe(403);

  expect(
    (
      await toggleSchedule(
        new NextRequest(`http://test/api/workflows/schedules/${schedA}/toggle`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        }),
        { params: Promise.resolve({ id: schedA }) },
      )
    ).status,
  ).toBe(403);

  expect(
    (
      await getAssignment(new NextRequest(`http://test/api/workflows/assignments/${assignA}`), {
        params: Promise.resolve({ id: assignA }),
      })
    ).status,
  ).toBe(403);

  expect(
    (
      await reassignAssignment(
        new NextRequest(`http://test/api/workflows/assignments/${assignA}/reassign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newUserId: 'gerente-a2' }),
        }),
        { params: Promise.resolve({ id: assignA }) },
      )
    ).status,
  ).toBe(403);
});

it('isolates schedule stats/toggle and assignment read/reassign across companies (OWNER_B)', async () => {
  state.user = { id: 'owner-b', role: 'OWNER', companyId: companyB, branchId: null };

  expect([400, 403, 404]).toContain(
    (await getScheduleStats(new NextRequest(`http://test/api/workflows/schedules/stats?branchId=${branchA1}`))).status,
  );
  expect([400, 403, 404]).toContain(
    (
      await toggleSchedule(
        new NextRequest(`http://test/api/workflows/schedules/${schedA}/toggle`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        }),
        { params: Promise.resolve({ id: schedA }) },
      )
    ).status,
  );
  expect([400, 403, 404]).toContain(
    (
      await getAssignment(new NextRequest(`http://test/api/workflows/assignments/${assignA}`), {
        params: Promise.resolve({ id: assignA }),
      })
    ).status,
  );
  expect([400, 403, 404]).toContain(
    (
      await reassignAssignment(
        new NextRequest(`http://test/api/workflows/assignments/${assignA}/reassign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newUserId: 'owner-b' }),
        }),
        { params: Promise.resolve({ id: assignA }) },
      )
    ).status,
  );
});

it('allows OWNER_A to read stats, toggle schedule, read assignment, and reassign within Company A (rejecting foreign assignee)', async () => {
  expect(
    (await getScheduleStats(new NextRequest(`http://test/api/workflows/schedules/stats?branchId=${branchA1}`))).status,
  ).toBe(200);

  expect(
    (
      await toggleSchedule(
        new NextRequest(`http://test/api/workflows/schedules/${schedA}/toggle`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ isActive: false }),
        }),
        { params: Promise.resolve({ id: schedA }) },
      )
    ).status,
  ).toBe(200);

  expect(
    (
      await getAssignment(new NextRequest(`http://test/api/workflows/assignments/${assignA}`), {
        params: Promise.resolve({ id: assignA }),
      })
    ).status,
  ).toBe(200);

  // Reassigning to user from Company B must be rejected
  expect(
    (
      await reassignAssignment(
        new NextRequest(`http://test/api/workflows/assignments/${assignA}/reassign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newUserId: 'owner-b' }),
        }),
        { params: Promise.resolve({ id: assignA }) },
      )
    ).status,
  ).toBe(400);

  // Reassigning to valid employee in Company A succeeds
  expect(
    (
      await reassignAssignment(
        new NextRequest(`http://test/api/workflows/assignments/${assignA}/reassign`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newUserId: 'emp-a1-other' }),
        }),
        { params: Promise.resolve({ id: assignA }) },
      )
    ).status,
  ).toBe(200);
});
