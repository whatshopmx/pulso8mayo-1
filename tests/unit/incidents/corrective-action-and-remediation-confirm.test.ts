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
  close: async () => {},
}));

vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema: await import('@/lib/db/schema') }) };
});

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: async () => ({ user: state.user }),
  requireTenant: async () => ({ id: state.user.companyId, branchId: state.user.branchId }),
}));

vi.mock('@/lib/api/with-auth', () => ({
  withRoleAuth: (roles: string[], handler: (req: NextRequest, ctx: unknown) => Promise<Response>) => {
    return async (req: NextRequest, routeCtx?: { params?: unknown }) => {
      if (!roles.includes(state.user.role)) {
        return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
      }
      try {
        return await handler(req, {
          params: routeCtx?.params,
          auth: {
            user: state.user,
            tenantId: state.user.companyId,
            branchId: state.user.branchId,
          },
        });
      } catch (error: unknown) {
        const { ApiHandler } = await import('@/lib/api/response');
        return ApiHandler.error(error);
      }
    };
  },
}));

import { db } from '@/lib/db';
import {
  branchComplianceServices,
  branches,
  companies,
  complianceServiceHistory,
  incidents,
  nom035ActionPlans,
  remediationActions,
  serviceProviders,
  workflowSchedules,
} from '@/lib/db/schema';
import {
  GET as getActionPlan,
  PUT as putActionPlan,
  DELETE as deleteActionPlan,
} from '@/app/api/compliance/nom-035/action-plan/[id]/route';
import { POST as confirmRemediation } from '@/app/api/remediation/actions/[id]/confirm/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const planA1 = 'dddddddd-0000-4000-8000-000000000001';
const incA1 = 'eeeeeeee-0000-4000-8000-000000000001';
const instA1 = 'eeeeeeee-0000-4000-8000-000000000002';
const remA1 = 'ffffffff-0000-4000-8000-000000000001';
const svcCfgA1 = '11111111-0000-4000-8000-000000000001';
const providerA = '22222222-0000-4000-8000-000000000001';
const providerB = '22222222-0000-4000-8000-000000000002';

beforeAll(async () => {
  for (const table of [
    companies,
    branches,
    nom035ActionPlans,
    incidents,
    serviceProviders,
    branchComplianceServices,
    complianceServiceHistory,
    workflowSchedules,
    remediationActions,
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
    sql`TRUNCATE remediation_actions, workflow_schedules, compliance_service_history, branch_compliance_services, service_providers, incidents, nom035_action_plans, branches, companies`,
  );

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true },
    { id: branchA2, companyId: companyA, name: 'Sucursal A2', active: true },
  ]);
  await db.insert(nom035ActionPlans).values({
    id: planA1,
    companyId: companyA,
    branchId: branchA1,
    title: 'Plan Correctivo A1',
    riskCategory: 'AMBIENTE',
    priority: 'HIGH',
    status: 'PENDING',
  });
  await db.insert(incidents).values({
    id: incA1,
    instanceId: instA1,
    branchId: branchA1,
    severity: 'HIGH',
    status: 'DETECTED',
    title: 'Plaga detectada',
  });
  await db.insert(serviceProviders).values([
    { id: providerA, companyId: companyA, name: 'Fumigadora A', serviceType: 'FUMIGATION' },
    { id: providerB, companyId: companyB, name: 'Fumigadora B', serviceType: 'FUMIGATION' },
  ]);
  await db.insert(branchComplianceServices).values({
    id: svcCfgA1,
    companyId: companyA,
    branchId: branchA1,
    serviceType: 'FUMIGATION',
    serviceName: 'Fumigación A1',
  });
  await db.insert(remediationActions).values({
    id: remA1,
    incidentId: incA1,
    serviceConfigId: svcCfgA1,
    companyId: companyA,
    branchId: branchA1,
    actionType: 'SCHEDULE_EXTERNAL_SERVICE',
    serviceType: 'FUMIGATION',
    status: 'PENDING',
  });
});

it('blocks EMPLEADO, READONLY, and GERENTE of branch A2 from mutating/deleting NOM-035 action plan of branch A1', async () => {
  state.user = { id: 'emp-a1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };
  expect((await getActionPlan(new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`), { params: Promise.resolve({ id: planA1 }) })).status).toBe(403);
  expect(
    (
      await putActionPlan(
        new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Editado por empleado' }),
        }),
        { params: Promise.resolve({ id: planA1 }) },
      )
    ).status,
  ).toBe(403);
  expect((await deleteActionPlan(new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`, { method: 'DELETE' }), { params: Promise.resolve({ id: planA1 }) })).status).toBe(403);

  state.user = { id: 'ro-a1', role: 'READONLY', companyId: companyA, branchId: branchA1 };
  expect((await deleteActionPlan(new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`, { method: 'DELETE' }), { params: Promise.resolve({ id: planA1 }) })).status).toBe(403);

  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };
  expect((await getActionPlan(new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`), { params: Promise.resolve({ id: planA1 }) })).status).toBe(403);
  expect(
    (
      await putActionPlan(
        new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: 'Ajeno' }),
        }),
        { params: Promise.resolve({ id: planA1 }) },
      )
    ).status,
  ).toBe(403);
  expect((await deleteActionPlan(new NextRequest(`http://test/api/compliance/nom-035/action-plan/${planA1}`, { method: 'DELETE' }), { params: Promise.resolve({ id: planA1 }) })).status).toBe(403);
});

it('rejects foreign-company providerId on remediation confirm without creating orphan workflowSchedules, and confirms atomically for valid provider', async () => {
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };

  const badProviderRes = await confirmRemediation(
    new NextRequest(`http://test/api/remediation/actions/${remA1}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        providerId: providerB,
        notes: 'Proveedor ajeno',
      }),
    }),
    { params: Promise.resolve({ id: remA1 }) },
  );
  expect([400, 403, 404]).toContain(badProviderRes.status);
  // Zero orphan schedules created!
  expect(await db.select().from(workflowSchedules)).toHaveLength(0);

  const okRes = await confirmRemediation(
    new NextRequest(`http://test/api/remediation/actions/${remA1}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        providerId: providerA,
        notes: 'Visita autorizada',
      }),
    }),
    { params: Promise.resolve({ id: remA1 }) },
  );
  expect(okRes.status).toBe(200);
  expect(await db.select().from(workflowSchedules)).toHaveLength(1);

  // Re-confirming an already confirmed action returns 400 and does NOT create a duplicate schedule
  const duplicateRes = await confirmRemediation(
    new NextRequest(`http://test/api/remediation/actions/${remA1}/confirm`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scheduledDate: new Date(Date.now() + 86_400_000).toISOString(),
        providerId: providerA,
      }),
    }),
    { params: Promise.resolve({ id: remA1 }) },
  );
  expect(duplicateRes.status).toBe(400);
  expect(await db.select().from(workflowSchedules)).toHaveLength(1);
});
