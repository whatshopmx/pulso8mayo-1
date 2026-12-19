import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const state = vi.hoisted(() => ({
  user: {
    id: 'emp-a1',
    role: 'EMPLEADO',
    companyId: 'aaaaaaaa-0000-4000-8000-000000000001' as string | null,
    branchId: 'cccccccc-0000-4000-8000-000000000001' as string | null,
  } as {
    id: string;
    role: string;
    companyId: string | null;
    branchId: string | null;
  } | null,
  signedKeys: [] as string[],
  aiVerifyCalls: 0,
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
}));

vi.mock('@/lib/auth', () => ({
  getSession: async () => (state.user ? { user: state.user } : null),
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
        throw ApiError.forbidden('Sin permiso para subir o verificar evidencia');
      }
      return { user: state.user };
    },
  };
});

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: async (_client: unknown, command: { input?: { Key?: string } }) => {
    if (command?.input?.Key) state.signedKeys.push(command.input.Key);
    return 'https://r2.example.invalid/signed-put';
  },
}));

vi.mock('@/lib/services/ai-service', () => ({
  AIService: {
    verifyPhoto: async () => {
      state.aiVerifyCalls += 1;
      return { passed: true, reason: 'OK', details: { confidence: 0.95 } };
    },
  },
}));

import { POST as uploadPost } from '@/app/api/upload/route';
import { POST as aiVerifyPost } from '@/app/api/ai/verify/route';
import { POST as aiDetectPost } from '@/app/api/ai/detect/route';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.user = {
    id: 'emp-a1',
    role: 'EMPLEADO',
    companyId: 'aaaaaaaa-0000-4000-8000-000000000001',
    branchId: 'cccccccc-0000-4000-8000-000000000001',
  };
  state.signedKeys = [];
  state.aiVerifyCalls = 0;
  process.env.R2_BUCKET_NAME = 'test-bucket';
  process.env.R2_ENDPOINT = 'https://r2.example.invalid';
  process.env.R2_ACCESS_KEY_ID = 'test-key';
  process.env.R2_SECRET_ACCESS_KEY = 'test-secret';
  process.env.R2_PUBLIC_URL = 'https://cdn.example.invalid';
});

it('blocks READONLY and company-less users from /api/upload, /api/ai/verify, and /api/ai/detect', async () => {
  for (const actor of [
    { id: 'ro-1', role: 'READONLY', companyId: 'aaaaaaaa-0000-4000-8000-000000000001', branchId: null },
    { id: 'orphan-1', role: 'EMPLEADO', companyId: null, branchId: null },
  ]) {
    state.user = actor;

    const up = await uploadPost(
      new NextRequest('http://test/api/upload', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ fileName: 'foto.jpg', fileType: 'image/jpeg' }),
      }),
    );
    expect(up.status).toBe(403);

    const ver = await aiVerifyPost(
      new Request('http://test/api/ai/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ photoUrl: 'https://cdn.example.invalid/foto.jpg', prompt: 'Check cleanliness' }),
      }),
    );
    expect(ver.status).toBe(403);

    const det = await aiDetectPost(
      new Request('http://test/api/ai/detect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ photoUrl: 'https://cdn.example.invalid/foto.jpg', object: 'thermometer' }),
      }),
    );
    expect(det.status).toBe(403);
  }
  expect(state.signedKeys).toHaveLength(0);
  expect(state.aiVerifyCalls).toBe(0);
});

it('rejects disallowed MIME types and sanitizes path traversal + scopes upload keys by companyId', async () => {
  const htmlRes = await uploadPost(
    new NextRequest('http://test/api/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fileName: 'evil.html', fileType: 'text/html' }),
    }),
  );
  expect(htmlRes.status).toBe(400);

  const traversalRes = await uploadPost(
    new NextRequest('http://test/api/upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fileName: '../../other-tenant/foto evidencia.jpg', fileType: 'image/jpeg' }),
    }),
  );
  expect(traversalRes.status).toBe(200);
  const body = await traversalRes.json();
  expect(body.key).toMatch(/^uploads\/aaaaaaaa-0000-4000-8000-000000000001\/emp-a1\/\d+-[a-zA-Z0-9._-]+$/);
  expect(body.key).not.toContain('..');
});

it('blocks SSRF/private/non-HTTPS URLs on /api/ai/verify and /api/ai/detect', async () => {
  for (const badUrl of [
    'http://127.0.0.1:3000/secret',
    'http://169.254.169.254/latest/meta-data/',
    'https://localhost/internal.jpg',
    'https://10.0.0.5/private.png',
    'http://cdn.example.invalid/insecure.jpg',
  ]) {
    const ver = await aiVerifyPost(
      new Request('http://test/api/ai/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ photoUrl: badUrl, prompt: 'Check' }),
      }),
    );
    expect(ver.status).toBe(400);

    const det = await aiDetectPost(
      new Request('http://test/api/ai/detect', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ photoUrl: badUrl, object: 'fridge' }),
      }),
    );
    expect(det.status).toBe(400);
  }
  expect(state.aiVerifyCalls).toBe(0);
});

it('allows EMPLEADO with valid companyId and safe HTTPS photoUrl on /api/ai/verify', async () => {
  const res = await aiVerifyPost(
    new Request('http://test/api/ai/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ photoUrl: 'https://cdn.example.invalid/ok.jpg', prompt: 'Check cleanliness' }),
    }),
  );
  expect(res.status).toBe(200);
  expect(state.aiVerifyCalls).toBe(1);
});
