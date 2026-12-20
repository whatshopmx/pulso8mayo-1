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
import {
  branches,
  companies,
  incidents,
  kpiAlerts,
  kpiDefinitions,
  workflowAssignments,
  workflowInstances,
  workflowTemplates,
} from '@/lib/db/schema';
import { GET as getAlertDistribution } from '@/app/api/analytics/alert-distribution/route';
import { GET as getAlertResolutionTime } from '@/app/api/analytics/alert-resolution-time/route';
import { GET as getWorkflowCompletionTrend } from '@/app/api/analytics/workflow-completion-trend/route';
import { GET as getTaskDurationByType } from '@/app/api/analytics/task-duration-by-type/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';
const kpiA = '11111111-0000-4000-8000-000000000001';
const alertA = '22222222-0000-4000-8000-000000000001';
const tplA = '33333333-0000-4000-8000-000000000001';
const instA1 = '44444444-0000-4000-8000-000000000001';
const incA1 = '55555555-0000-4000-8000-000000000001';
const assignA1 = '66666666-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [
    companies,
    branches,
    kpiDefinitions,
    kpiAlerts,
    workflowTemplates,
    workflowInstances,
    workflowAssignments,
    incidents,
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
    sql`TRUNCATE incidents, workflow_assignments, workflow_instances, workflow_templates, kpi_alerts, kpi_definitions, branches, companies`,
  );

  const now = new Date();
  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true },
    { id: branchB1, companyId: companyB, name: 'Sucursal B1', active: true },
  ]);
  await db.insert(kpiDefinitions).values({
    id: kpiA,
    companyId: companyA,
    name: 'KPI A',
    metricType: 'COMPLIANCE',
    unit: '%',
  });
  await db.insert(kpiAlerts).values({
    id: alertA,
    kpiId: kpiA,
    branchId: branchA1,
    alertType: 'CRITICAL',
    status: 'ACTIVE',
    createdAt: now,
  });
  await db.insert(workflowTemplates).values({
    id: tplA,
    companyId: companyA,
    name: 'NOM-251 A1',
    category: 'CALIDAD',
    complianceType: 'NOM_251',
    steps: [],
  });
  await db.insert(workflowInstances).values({
    id: instA1,
    workflowTemplateId: tplA,
    branchId: branchA1,
    status: 'COMPLETED',
    createdAt: now,
  });
  await db.insert(workflowAssignments).values({
    id: assignA1,
    instanceId: instA1,
    status: 'COMPLETED',
    createdAt: new Date(now.getTime() - 600_000),
    completedAt: now,
  });
  await db.insert(incidents).values({
    id: incA1,
    instanceId: instA1,
    branchId: branchA1,
    severity: 'CRITICAL',
    status: 'DETECTED',
    title: 'Incidente Crítico A1',
    createdAt: now,
  });
});

it('blocks EMPLEADO from all 4 analytics chart endpoints', async () => {
  state.user = { id: 'emp-a1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };

  expect((await getAlertDistribution()).status).toBe(403);
  expect((await getAlertResolutionTime(new NextRequest('http://test/api/analytics/alert-resolution-time'))).status).toBe(403);
  expect((await getWorkflowCompletionTrend(new NextRequest('http://test/api/analytics/workflow-completion-trend'))).status).toBe(403);
  expect((await getTaskDurationByType(new NextRequest('http://test/api/analytics/task-duration-by-type'))).status).toBe(403);
});

it('isolates all 4 analytics chart endpoints strictly to Company B (zero leak from Company A)', async () => {
  state.user = { id: 'owner-b', role: 'OWNER', companyId: companyB, branchId: null };

  // 1. alert-distribution must NOT include Company A's incidents
  const distRes = await getAlertDistribution();
  expect(distRes.status).toBe(200);
  expect((await distRes.json()).alertDistribution).toEqual([]);

  // 2. alert-resolution-time must NOT include Company A's kpiAlerts
  const resTime = await getAlertResolutionTime(new NextRequest('http://test/api/analytics/alert-resolution-time'));
  expect(resTime.status).toBe(200);
  expect((await resTime.json()).totalActive).toBe(0);

  // 3. workflow-completion-trend must NOT include Company A's workflows and must reject branchA1
  const trendRes = await getWorkflowCompletionTrend(new NextRequest('http://test/api/analytics/workflow-completion-trend'));
  expect(trendRes.status).toBe(200);
  expect((await trendRes.json()).trend).toEqual([]);
  expect([400, 403, 404]).toContain(
    (await getWorkflowCompletionTrend(new NextRequest(`http://test/api/analytics/workflow-completion-trend?branchId=${branchA1}`))).status,
  );

  // 4. task-duration-by-type must NOT include Company A's assignments and must reject branchA1
  const durRes = await getTaskDurationByType(new NextRequest('http://test/api/analytics/task-duration-by-type'));
  expect(durRes.status).toBe(200);
  expect((await durRes.json()).taskTypes).toEqual([]);
  expect([400, 403, 404]).toContain(
    (await getTaskDurationByType(new NextRequest(`http://test/api/analytics/task-duration-by-type?branchId=${branchA1}`))).status,
  );
});
