import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: {
    id: 'gerente-a1',
    role: 'GERENTE',
    companyId: 'aaaaaaaa-0000-4000-8000-000000000001',
    branchId: 'cccccccc-0000-4000-8000-000000000001' as string | null,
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
  requireTenantAuth: async () => ({
    user: state.user,
    tenantId: state.user.companyId,
    branchId: state.user.branchId,
  }),
}));

vi.mock('@/lib/storage/r2-client', () => ({
  isR2Configured: () => false,
  generatePresignedUrl: async (k: string) => `https://r2.example.invalid/${k}`,
  uploadToR2: async () => {},
}));

import { db } from '@/lib/db';
import { branches, companies, evidence, exceptions, invoices } from '@/lib/db/schema';
import {
  POST as attachExceptionEvidence,
  DELETE as deleteExceptionEvidence,
} from '@/app/api/exceptions/[id]/evidence/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const exc1 = 'dddddddd-0000-4000-8000-000000000001';
const exc2 = 'dddddddd-0000-4000-8000-000000000002';
const inv1 = 'eeeeeeee-0000-4000-8000-000000000001';
const evExc1 = '11111111-0000-4000-8000-000000000001';
const evExc2 = '11111111-0000-4000-8000-000000000002';
const evInv1 = '11111111-0000-4000-8000-000000000003';

beforeAll(async () => {
  await db.execute(sql`CREATE TYPE evidence_kind AS ENUM ('PHOTO', 'FILE', 'VOICE', 'VIDEO', 'TEXT')`);
  await db.execute(sql`CREATE TYPE evidence_entity_type AS ENUM ('INVOICE', 'PAYMENT', 'EXCEPTION', 'SALE_RECOVERY', 'WORKFLOW_STEP')`);
  for (const table of [companies, branches, exceptions, invoices, evidence]) {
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
  state.user = { id: 'gerente-a1', role: 'GERENTE', companyId: companyA, branchId: branchA1 };
  await db.execute(sql`TRUNCATE evidence, invoices, exceptions, branches, companies`);

  await db.insert(companies).values({ id: companyA, name: 'Grupo A' });
  await db.insert(branches).values({ id: branchA1, companyId: companyA, name: 'Sucursal A1', active: true });
  await db.insert(exceptions).values([
    {
      id: exc1,
      companyId: companyA,
      branchId: branchA1,
      domain: 'operacion',
      qsrCategory: 'INOCUIDAD',
      severity: 'high',
      status: 'OPEN',
      subjectType: 'incident',
      subjectId: 'inc-1',
      reason: 'Excepción 1',
    },
    {
      id: exc2,
      companyId: companyA,
      branchId: branchA1,
      domain: 'operacion',
      qsrCategory: 'INOCUIDAD',
      severity: 'high',
      status: 'OPEN',
      subjectType: 'incident',
      subjectId: 'inc-2',
      reason: 'Excepción 2',
    },
  ]);
  await db.insert(invoices).values({
    id: inv1,
    companyId: companyA,
    branchId: branchA1,
    uuid: 'CFDI-UUID-001',
    total: 150000,
  });
  await db.insert(evidence).values([
    {
      id: evExc1,
      companyId: companyA,
      branchId: branchA1,
      entityType: 'EXCEPTION',
      entityId: exc1,
      kind: 'PHOTO',
      url: 'https://cdn.example.invalid/exc1.jpg',
    },
    {
      id: evExc2,
      companyId: companyA,
      branchId: branchA1,
      entityType: 'EXCEPTION',
      entityId: exc2,
      kind: 'PHOTO',
      url: 'https://cdn.example.invalid/exc2.jpg',
    },
    {
      id: evInv1,
      companyId: companyA,
      branchId: branchA1,
      entityType: 'INVOICE',
      entityId: inv1,
      kind: 'FILE',
      url: 'https://cdn.example.invalid/cfdi.pdf',
    },
  ]);
});

it('blocks deleting INVOICE evidence or another exception evidence through /api/exceptions/[id]/evidence', async () => {
  // Attempt to delete financial INVOICE evidence via exception route
  const delInv = await deleteExceptionEvidence(
    new NextRequest(`http://test/api/exceptions/${exc1}/evidence?evidenceId=${evInv1}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id: exc1 }) },
  );
  expect([403, 404]).toContain(delInv.status);

  // Attempt to delete exc2 evidence via exc1 route
  const delOtherExc = await deleteExceptionEvidence(
    new NextRequest(`http://test/api/exceptions/${exc1}/evidence?evidenceId=${evExc2}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id: exc1 }) },
  );
  expect(delOtherExc.status).toBe(404);

  // Both protected evidences remain active (deletedAt IS NULL)
  const active = await db.execute(sql`SELECT id FROM evidence WHERE deleted_at IS NULL`);
  expect(active.rows).toHaveLength(3);

  // Deleting exc1's own evidence succeeds
  const delOwn = await deleteExceptionEvidence(
    new NextRequest(`http://test/api/exceptions/${exc1}/evidence?evidenceId=${evExc1}`, { method: 'DELETE' }),
    { params: Promise.resolve({ id: exc1 }) },
  );
  expect(delOwn.status).toBe(200);
});

it('rejects unsafe URL schemes / SSRF URLs when attaching JSON evidence to an exception', async () => {
  for (const badUrl of ['javascript:alert(1)', 'data:text/html,<h1>xss</h1>', 'http://127.0.0.1:3000/internal']) {
    const res = await attachExceptionEvidence(
      new NextRequest(`http://test/api/exceptions/${exc1}/evidence`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: badUrl, mimeType: 'image/jpeg' }),
      }),
      { params: Promise.resolve({ id: exc1 }) },
    );
    expect(res.status).toBe(400);
  }

  const ok = await attachExceptionEvidence(
    new NextRequest(`http://test/api/exceptions/${exc1}/evidence`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://cdn.example.invalid/new-proof.jpg', mimeType: 'image/jpeg' }),
    }),
    { params: Promise.resolve({ id: exc1 }) },
  );
  expect(ok.status).toBe(201);
});
