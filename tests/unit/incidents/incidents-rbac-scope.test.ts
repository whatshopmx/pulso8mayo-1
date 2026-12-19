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

vi.mock('@/lib/api/with-auth', () => ({
  withTenantAuth: (handler: (req: NextRequest, ctx: unknown) => Promise<Response>) => {
    return (req: NextRequest, routeCtx?: { params?: unknown }) =>
      handler(req, {
        params: routeCtx?.params,
        auth: {
          user: state.user,
          tenantId: state.user.companyId,
          branchId: state.user.branchId,
        },
      });
  },
  withRoleAuth: (roles: string[], handler: (req: NextRequest, ctx: unknown) => Promise<Response>) => {
    return (req: NextRequest, routeCtx?: { params?: unknown }) => {
      if (!roles.includes(state.user.role)) {
        return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
      }
      return handler(req, {
        params: routeCtx?.params,
        auth: {
          user: state.user,
          tenantId: state.user.companyId,
          branchId: state.user.branchId,
        },
      });
    };
  },
}));

vi.mock('@/lib/services/incident-engine', () => ({
  IncidentEngine: {
    resolveIncident: async (id: string, resolution: string, userId: string) => ({
      id,
      resolution,
      resolvedBy: userId,
      status: 'RESOLVED',
    }),
  },
}));

vi.mock('@/lib/services/escalation-service', () => ({
  EscalationService: {
    manualEscalate: async () => {},
  },
}));

vi.mock('@/lib/services/remediation-service', () => ({
  RemediationService: {
    validateRemediationCompletion: async () => ({ passed: true, reason: 'OK' }),
    recordEvidence: async () => {},
    trackRemediationAttempt: async () => ({ message: 'OK' }),
  },
}));

import { db } from '@/lib/db';
import { branches, companies, incidents } from '@/lib/db/schema';
import { GET as listIncidents, POST as createIncident } from '@/app/api/incidents/route';
import { PATCH as resolveIncident } from '@/app/api/incidents/[id]/route';
import { POST as remediateIncident } from '@/app/api/incidents/[id]/remediate/route';
import { POST as escalateIncident } from '@/app/api/incidents/[id]/escalate/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const incA1 = 'dddddddd-0000-4000-8000-000000000001';
const instA1 = 'eeeeeeee-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [companies, branches, incidents]) {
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
  await db.execute(sql`TRUNCATE incidents, branches, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true },
    { id: branchA2, companyId: companyA, name: 'Sucursal A2', active: true },
  ]);
  await db.insert(incidents).values({
    id: incA1,
    instanceId: instA1,
    branchId: branchA1,
    severity: 'HIGH',
    status: 'DETECTED',
    title: 'Falla refrigerador A1',
    detectedBy: 'owner-a',
  });
});

it('scopes GET /api/incidents by branch and blocks cross-branch and cross-tenant POST /api/incidents', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };
  const listDefault = await listIncidents(new NextRequest('http://test/api/incidents'));
  expect(listDefault.status).toBe(200);
  expect((await listDefault.json()).incidents).toEqual([]);

  const listForeignBranch = await listIncidents(new NextRequest(`http://test/api/incidents?branchId=${branchA1}`));
  expect(listForeignBranch.status).toBe(403);

  const postForeignBranch = await createIncident(
    new NextRequest('http://test/api/incidents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowInstanceId: instA1,
        branchId: branchA1,
        severity: 'HIGH',
        title: 'Intrusión A1',
      }),
    }),
  );
  expect(postForeignBranch.status).toBe(403);

  state.user = { id: 'owner-b', role: 'OWNER', companyId: companyB, branchId: null };
  const postForeignTenant = await createIncident(
    new NextRequest('http://test/api/incidents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workflowInstanceId: instA1,
        branchId: branchA1,
        severity: 'CRITICAL',
        title: 'Cross-tenant write',
      }),
    }),
  );
  expect(postForeignTenant.status).toBe(404);
});

it('blocks READONLY from creating/remediating/resolving/escalating and blocks EMPLEADO from resolving or escalating', async () => {
  state.user = { id: 'ro-a1', role: 'READONLY', companyId: companyA, branchId: branchA1 };
  expect(
    (
      await createIncident(
        new NextRequest('http://test/api/incidents', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workflowInstanceId: instA1,
            branchId: branchA1,
            severity: 'LOW',
            title: 'Readonly create',
          }),
        }),
      )
    ).status,
  ).toBe(403);

  expect(
    (
      await remediateIncident(
        new NextRequest(`http://test/api/incidents/${incA1}/remediate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stepIndex: 0, evidence: 'Texto' }),
        }),
        { params: Promise.resolve({ id: incA1 }) },
      )
    ).status,
  ).toBe(403);

  for (const role of ['READONLY', 'EMPLEADO']) {
    state.user = { id: `${role.toLowerCase()}-a1`, role, companyId: companyA, branchId: branchA1 };
    expect(
      (
        await resolveIncident(
          new NextRequest(`http://test/api/incidents/${incA1}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ resolution: 'Auto-resuelto' }),
          }),
          { params: Promise.resolve({ id: incA1 }) },
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await escalateIncident(
          new NextRequest(`http://test/api/incidents/${incA1}/escalate`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ targetLevel: 'LEVEL_2' }),
          }),
          { params: Promise.resolve({ id: incA1 }) },
        )
      ).status,
    ).toBe(403);
  }
});

it('allows OWNER_A to create, remediate, escalate, and resolve incidents within Company A', async () => {
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };
  expect(
    (
      await createIncident(
        new NextRequest('http://test/api/incidents', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            workflowInstanceId: instA1,
            branchId: branchA1,
            severity: 'MEDIUM',
            title: 'Incidente válido',
          }),
        }),
      )
    ).status,
  ).toBe(201);

  expect(
    (
      await remediateIncident(
        new NextRequest(`http://test/api/incidents/${incA1}/remediate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stepIndex: 0, evidence: 'Corregido' }),
        }),
        { params: Promise.resolve({ id: incA1 }) },
      )
    ).status,
  ).toBe(200);

  expect(
    (
      await escalateIncident(
        new NextRequest(`http://test/api/incidents/${incA1}/escalate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ targetLevel: 'LEVEL_2' }),
        }),
        { params: Promise.resolve({ id: incA1 }) },
      )
    ).status,
  ).toBe(200);

  expect(
    (
      await resolveIncident(
        new NextRequest(`http://test/api/incidents/${incA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ resolution: 'Equipo reparado' }),
        }),
        { params: Promise.resolve({ id: incA1 }) },
      )
    ).status,
  ).toBe(200);
});
