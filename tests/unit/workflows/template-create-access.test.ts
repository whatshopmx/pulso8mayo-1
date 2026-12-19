import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: { id: 'owner-a', role: 'OWNER', companyId: 'aaaaaaaa-0000-4000-8000-000000000001' } as {
    id: string;
    role: string;
    companyId: string | null;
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

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}));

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
        throw ApiError.forbidden('Sin permiso para esta acción de workflows');
      }
      return { user: state.user };
    },
  };
});

import { db } from '@/lib/db';
import { workflowTemplates } from '@/lib/db/schema';
import { GET, POST } from '@/app/api/workflows/templates/route';

const companyA = 'aaaaaaaa-0000-4000-8000-000000000001';

beforeAll(async () => {
  const config = getTableConfig(workflowTemplates);
  const columns = config.columns.map((column) => {
    const raw = column.getSQLType();
    const type = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw) ? raw : 'text';
    const defaultClause = column.name === 'id' && type === 'uuid' ? ' DEFAULT gen_random_uuid()' : '';
    return `"${column.name}" ${type}${column.name === 'id' ? ' PRIMARY KEY' : ''}${defaultClause}`;
  });
  await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`));
}, 60_000);

afterAll(() => state.close());

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.user = { id: 'owner-a', role: 'OWNER', companyId: companyA };
  await db.execute(sql`TRUNCATE workflow_templates`);
});

const postTemplate = (body: Record<string, unknown>) =>
  POST(
    new NextRequest('http://test/api/workflows/templates', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );

it('rejects unauthenticated and EMPLEADO/READONLY template creation with 401/403 without writing to DB', async () => {
  state.user = null;
  expect((await postTemplate({ name: 'Anon', category: 'OPERACIONES' })).status).toBe(401);

  for (const role of ['EMPLEADO', 'READONLY']) {
    state.user = { id: `u-${role}`, role, companyId: companyA };
    expect((await postTemplate({ name: 'No autorizado', category: 'OPERACIONES' })).status).toBe(403);
  }

  expect(await db.select().from(workflowTemplates)).toHaveLength(0);
});

it('rejects blank name/category with 400 and allows OWNER to create and list company-scoped templates', async () => {
  expect((await postTemplate({ name: '   ', category: 'OPERACIONES' })).status).toBe(400);
  expect((await postTemplate({ name: 'Checklist', category: '   ' })).status).toBe(400);

  const created = await postTemplate({
    name: 'Checklist Apertura',
    category: 'operaciones',
    steps: [{ id: 's1', title: 'Revisar gas', type: 'CHECKBOX', required: true }],
  });
  expect(created.status).toBe(201);

  const listed = await GET(new NextRequest('http://test/api/workflows/templates'));
  expect(listed.status).toBe(200);
  const body = await listed.json();
  expect(body.data).toHaveLength(1);
  expect(body.data[0].name).toBe('Checklist Apertura');
});
