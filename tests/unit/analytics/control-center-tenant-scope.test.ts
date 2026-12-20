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

vi.mock('@/lib/services/analytics-service', () => ({
  getExecutiveSummary: async () => ({ ok: true }),
}));

import { db } from '@/lib/db';
import { branches, companies, incidents, inventoryBatches, workflowInstances } from '@/lib/db/schema';
import { GET as getRealtime } from '@/app/api/analytics/realtime/route';
import { GET as getStockValuation } from '@/app/api/analytics/inventory/stock-valuation/route';
import { GET as getExecutiveSummaryRoute } from '@/app/api/analytics/executive-summary/route';
import { GET as getBranchPerformance } from '@/app/api/analytics/branch-performance/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchB1 = 'cccccccc-0000-4000-8000-000000000003';
const instA1 = 'dddddddd-0000-4000-8000-000000000001';
const incA1 = 'eeeeeeee-0000-4000-8000-000000000001';
const batchA1 = 'ffffffff-0000-4000-8000-000000000001';

beforeAll(async () => {
  for (const table of [companies, branches, workflowInstances, incidents, inventoryBatches]) {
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
  await db.execute(sql`TRUNCATE inventory_batches, incidents, workflow_instances, branches, companies`);

  await db.insert(companies).values([
    { id: companyA, name: 'Grupo A' },
    { id: companyB, name: 'Grupo B' },
  ]);
  await db.insert(branches).values([
    { id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true },
    { id: branchB1, companyId: companyB, name: 'Sucursal B1', active: true },
  ]);
  await db.insert(workflowInstances).values({
    id: instA1,
    workflowTemplateId: 'tpl-a',
    branchId: branchA1,
    status: 'IN_PROGRESS',
    createdAt: new Date(),
  });
  await db.insert(incidents).values({
    id: incA1,
    instanceId: instA1,
    branchId: branchA1,
    severity: 'HIGH',
    status: 'DETECTED',
    title: 'Incidente A1',
    createdAt: new Date(),
  });
  await db.insert(inventoryBatches).values({
    id: batchA1,
    itemId: '11111111-0000-4000-8000-000000000001',
    branchId: branchA1,
    batchNumber: 'LOT-A1',
    initialQuantity: '10',
    currentQuantity: '10',
    unitCost: '50',
  });
});

it('blocks EMPLEADO from control-center analytics endpoints', async () => {
  state.user = { id: 'emp-a1', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };

  expect((await getExecutiveSummaryRoute(new NextRequest('http://test/api/analytics/executive-summary'))).status).toBe(403);
  expect((await getBranchPerformance(new NextRequest('http://test/api/analytics/branch-performance'))).status).toBe(403);
  expect((await getStockValuation(new NextRequest('http://test/api/analytics/inventory/stock-valuation'))).status).toBe(403);
  expect((await getRealtime(new NextRequest('http://test/api/analytics/realtime'))).status).toBe(403);
});

it('isolates stock-valuation and realtime SSE metrics strictly to the authenticated tenant', async () => {
  // OWNER_B has zero inventory batches and zero workflows/incidents
  state.user = { id: 'owner-b', role: 'OWNER', companyId: companyB, branchId: null };

  // Stock valuation must NOT include Company A's batch (totalValue = 500)
  const valRes = await getStockValuation(new NextRequest('http://test/api/analytics/inventory/stock-valuation'));
  expect(valRes.status).toBe(200);
  const valBody = await valRes.json();
  expect(valBody.totalValue).toBe(0);
  expect(valBody.itemCount).toBe(0);

  // Requesting Company A's branchId must be rejected
  const foreignValRes = await getStockValuation(
    new NextRequest(`http://test/api/analytics/inventory/stock-valuation?branchId=${branchA1}`),
  );
  expect([403, 404]).toContain(foreignValRes.status);

  // Realtime SSE with Company A's branchId must be rejected
  const foreignRtRes = await getRealtime(
    new NextRequest(`http://test/api/analytics/realtime?branchId=${branchA1}`),
  );
  expect([400, 403, 404]).toContain(foreignRtRes.status);

  // Realtime SSE for Company B must stream 0 activeWorkflows and 0 openIncidents (never Company A's)
  const ac = new AbortController();
  const rtRes = await getRealtime(
    new NextRequest('http://test/api/analytics/realtime', { signal: ac.signal }),
  );
  expect(rtRes.status).toBe(200);
  const reader = rtRes.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (let i = 0; i < 3; i++) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value);
    if (text.includes('event: metrics')) break;
  }
  ac.abort();
  expect(text).toContain('"activeWorkflows":0');
  expect(text).toContain('"openIncidents":0');
});
