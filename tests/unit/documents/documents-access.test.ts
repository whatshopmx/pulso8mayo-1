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

vi.mock('@/lib/storage/r2-client', () => ({
  generatePresignedUrl: async (key: string) => `https://r2.example.invalid/signed/${key}`,
}));

import { db } from '@/lib/db';
import { branches, companies, employeeDocuments, users } from '@/lib/db/schema';
import { GET as getDocuments, POST as postDocument, DELETE as deleteDocument } from '@/app/api/documents/route';
import { GET as getDocumentUrl } from '@/app/api/documents/url/route';
import { PATCH as validateDocument, GET as getValidateCompliance } from '@/app/api/documents/validate/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';
const companyB = 'bbbbbbbb-0000-4000-8000-000000000001';
const branchA1 = 'cccccccc-0000-4000-8000-000000000001';
const branchA2 = 'cccccccc-0000-4000-8000-000000000002';
const docA1 = 'dddddddd-0000-4000-8000-000000000001';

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
  ]);
  await db.insert(employeeDocuments).values({
    id: docA1,
    userId: 'emp-a1',
    companyId: companyA,
    branchId: branchA1,
    documentType: 'CONTRACT',
    documentName: 'Contrato Confidencial Emp A1',
    documentUrl: 'https://cdn.example.invalid/contrato.pdf',
    fileKey: 'docs/emp-a1/contrato.pdf',
    uploadedBy: 'emp-a1',
    status: 'PENDING',
    isValid: true,
    isRequired: true,
  });
});

it('blocks EMPLEADO peer from reading another employee document, listing by type/userId, or getting presigned URL', async () => {
  state.user = { id: 'emp-a1-peer', role: 'EMPLEADO', companyId: companyA, branchId: branchA1 };

  expect((await getDocuments(new NextRequest(`http://test/api/documents?documentId=${docA1}`))).status).toBe(403);
  expect((await getDocuments(new NextRequest('http://test/api/documents?userId=emp-a1'))).status).toBe(403);
  expect((await getDocuments(new NextRequest('http://test/api/documents?documentType=CONTRACT'))).status).toBe(403);
  expect((await getDocumentUrl(new NextRequest(`http://test/api/documents/url?documentId=${docA1}`))).status).toBe(403);
});

it('blocks GERENTE of branch A2 from reading, downloading, validating, or deleting branch A1 documents', async () => {
  state.user = { id: 'gerente-a2', role: 'GERENTE', companyId: companyA, branchId: branchA2 };

  expect((await getDocuments(new NextRequest(`http://test/api/documents?documentId=${docA1}`))).status).toBe(403);
  expect((await getDocumentUrl(new NextRequest(`http://test/api/documents/url?documentId=${docA1}`))).status).toBe(403);
  expect(
    (
      await validateDocument(
        new NextRequest(`http://test/api/documents/validate?documentId=${docA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'VALIDATED' }),
        }),
      )
    ).status,
  ).toBe(403);
  expect((await getValidateCompliance(new NextRequest(`http://test/api/documents/validate?branchId=${branchA1}`))).status).toBe(403);
  expect((await deleteDocument(new NextRequest(`http://test/api/documents?documentId=${docA1}`, { method: 'DELETE' }))).status).toBe(403);
});

it('blocks READONLY from uploading documents and allows OWNER to upload, validate, and delete within Company A', async () => {
  state.user = { id: 'ro-a1', role: 'READONLY', companyId: companyA, branchId: branchA1 };
  expect(
    (
      await postDocument(
        new NextRequest('http://test/api/documents', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            documentType: 'ID',
            documentName: 'INE Readonly',
            documentUrl: 'https://cdn.example.invalid/ine.pdf',
          }),
        }),
      )
    ).status,
  ).toBe(403);

  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA, branchId: null };
  expect(
    (
      await validateDocument(
        new NextRequest(`http://test/api/documents/validate?documentId=${docA1}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'VALIDATED' }),
        }),
      )
    ).status,
  ).toBe(200);

  expect((await getDocumentUrl(new NextRequest(`http://test/api/documents/url?documentId=${docA1}`))).status).toBe(200);

  expect(
    (
      await postDocument(
        new NextRequest('http://test/api/documents', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            userId: 'emp-a1',
            documentType: 'ID',
            documentName: 'INE Emp A1',
            documentUrl: 'https://cdn.example.invalid/ine-emp.pdf',
          }),
        }),
      )
    ).status,
  ).toBe(200);

  expect((await deleteDocument(new NextRequest(`http://test/api/documents?documentId=${docA1}`, { method: 'DELETE' }))).status).toBe(200);
});
