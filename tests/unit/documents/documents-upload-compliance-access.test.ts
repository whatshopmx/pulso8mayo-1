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

vi.mock('@/lib/storage/upload-handler', () => ({
  handleDocumentUpload: async (input: { companyId: string; userId: string; fileName: string; mimeType: string }) => ({
    url: `https://cdn.example.invalid/${input.companyId}/${input.userId}/${input.fileName}`,
    fileKey: `docs/${input.companyId}/${input.userId}/${input.fileName}`,
    fileSize: 128,
    mimeType: input.mimeType || 'application/pdf',
  }),
}));

import { db } from '@/lib/db';
import { branches, companies, employeeDocuments, users } from '@/lib/db/schema';
import { POST as uploadDocument } from '@/app/api/documents/upload/route';
import { GET as getCompliance } from '@/app/api/documents/compliance/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';

beforeAll(async () => {
  for (const table of [companies, branches, users, employeeDocuments]) {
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
  await db.execute(sql`TRUNCATE employee_documents, users, branches, companies`);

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
    { id: 'emp-a1-peer', email: 'emp-a1-peer@example.test', name: 'Emp A1 Peer', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 },
    { id: 'ro-a1', email: 'ro-a1@example.test', name: 'Readonly A1', role: 'READONLY', companyId: companyA, branchId: branchA1 },
    { id: 'emp-b1', email: 'emp-b1@example.test', name: 'Emp B1', role: 'EMPLEADO', companyId: companyB, branchId: null },
  ]);
});

function makeUploadRequest(fields: Record<string, string>) {
  const formData = new FormData();
  formData.append('file', new File(['pdf-bytes'], 'contrato.pdf', { type: 'application/pdf' }));
  for (const [k, v] of Object.entries(fields)) {
    formData.append(k, v);
  }
  return new NextRequest('http://test/api/documents/upload', {
    method: 'POST',
    body: formData,
  });
}

it('blocks EMPLEADO from dumping company compliance or reading peer compliance, and blocks GERENTE A2 from reading branch A1 compliance', async () => {
  state.user = { id: 'emp-a1-peer', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };
  expect((await getCompliance(new NextRequest('http://test/api/documents/compliance'))).status).toBe(403);
  expect((await getCompliance(new NextRequest('http://test/api/documents/compliance?userId=emp-a1'))).status).toBe(403);
  // Self compliance is allowed
  expect((await getCompliance(new NextRequest('http://test/api/documents/compliance?userId=emp-a1-peer'))).status).toBe(200);

  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };
  expect((await getCompliance(new NextRequest(`http://test/api/documents/compliance?branchId=${branchA1}`))).status).toBe(403);
  expect((await getCompliance(new NextRequest('http://test/api/documents/compliance?userId=emp-a1'))).status).toBe(403);

  // GERENTE A2 default compliance only returns branch A2 users (no leak of emp-a1)
  const scopedRes = await getCompliance(new NextRequest('http://test/api/documents/compliance'));
  expect(scopedRes.status).toBe(200);
  const scopedBody = await scopedRes.json();
  expect(scopedBody.employees.map((e: { userId: string }) => e.userId)).not.toContain('emp-a1');
});

it('blocks READONLY upload, blocks GERENTE A2 uploading for branch A1 or foreign tenant user, and allows OWNER upload for Company A employee', async () => {
  state.user = { id: 'ro-a1', role: 'READONLY', companyId: companyA, branchId: branchA1 };
  expect(
    (
      await uploadDocument(
        makeUploadRequest({ documentType: 'ID', documentName: 'INE Readonly' }),
      )
    ).status,
  ).toBe(403);

  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };
  expect(
    (
      await uploadDocument(
        makeUploadRequest({ userId: 'emp-a1', documentType: 'CONTRACT', documentName: 'Ajeno' }),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await uploadDocument(
        makeUploadRequest({ userId: 'emp-b1', documentType: 'CONTRACT', documentName: 'Otra Empresa' }),
      )
    ).status,
  ).toBe(404);

  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };
  expect(
    (
      await uploadDocument(
        makeUploadRequest({ userId: 'emp-a1', documentType: 'CONTRACT', documentName: 'Contrato A1' }),
      )
    ).status,
  ).toBe(200);
});
