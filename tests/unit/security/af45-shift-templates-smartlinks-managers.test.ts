import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockGetSession,
  mockRequireAuth,
  mockRequireTenant,
  mockAssertBranchOfCompany,
  mockRequireExecutionAccess,
  mockAssertExecutionInScope,
  mockCreateSmartLink,
  mockGetBranchManagers,
  mockDb,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockRequireTenant: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockRequireExecutionAccess: vi.fn(),
  mockAssertExecutionInScope: vi.fn(),
  mockCreateSmartLink: vi.fn(),
  mockGetBranchManagers: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    query: {
      shiftTemplates: {
        findFirst: vi.fn(),
        findMany: vi.fn(),
      },
      workflowInstances: {
        findFirst: vi.fn(),
      },
    },
  },
}));

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock('@/lib/auth', () => ({
  auth: {
    api: {
      getSession: mockGetSession,
    },
  },
}));

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: mockRequireAuth,
  requireTenant: mockRequireTenant,
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/workflows/execution-access', () => ({
  requireExecutionAccess: mockRequireExecutionAccess,
  assertExecutionInScope: mockAssertExecutionInScope,
}));

vi.mock('@/lib/services/smart-link-service', () => ({
  SmartLinkService: {
    createSmartLink: mockCreateSmartLink,
  },
}));

vi.mock('@/lib/services/branch-service', () => ({
  BranchService: {
    getBranchManagers: mockGetBranchManagers,
  },
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import {
  POST as postShiftTemplate,
  DELETE as deleteShiftTemplate,
} from '@/app/api/shift-templates/route';
import { POST as generateShiftsFromTemplate } from '@/app/api/shift-templates/generate/route';
import { POST as generateSmartLink } from '@/app/api/smart-links/generate/route';
import { GET as getBranchManagers } from '@/app/api/branches/managers/route';
import { ApiError } from '@/lib/api/error';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('AF-45 shift templates, smart-links generate & branch managers RBAC/scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const templateId = '33333333-3333-4333-8333-333333333333';
  const instanceId = '44444444-4444-4444-8444-444444444444';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockRequireTenant.mockResolvedValue({ id: 'tenant-1', userId: 'u-1', branchId: branch1 });
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: 'new-1' }]),
      }),
    });
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: templateId }]),
        }),
      }),
    });
    mockDb.query.shiftTemplates.findFirst.mockResolvedValue({
      id: templateId,
      companyId: 'tenant-1',
      branchId: branch2,
      daysOfWeek: [1, 2, 3],
      startTime: '08:00',
      endTime: '16:00',
      role: 'Mesero',
    });
    mockDb.query.workflowInstances.findFirst.mockResolvedValue(null);
    mockDb.select.mockImplementation(() => makeSelectChain([]));
    mockCreateSmartLink.mockResolvedValue({ token: 'tok-1' });
    mockGetBranchManagers.mockResolvedValue([]);
    mockRequireExecutionAccess.mockResolvedValue({
      userId: 'mgr-1',
      companyId: 'tenant-1',
      role: 'GERENTE',
      branchId: branch1,
    });
    mockAssertExecutionInScope.mockResolvedValue(undefined);
  });

  it('blocks EMPLEADO on POST and cross-tenant DELETE on /api/shift-templates', async () => {
    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: branch1 },
    });
    const postRes = await postShiftTemplate(
      new NextRequest('http://localhost/api/shift-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Matutino',
          branchId: branch1,
          role: 'Mesero',
          startTime: '08:00',
          endTime: '16:00',
          daysOfWeek: [1, 2],
          validFrom: '2026-12-01',
        }),
      })
    );
    expect(postRes.status).toBe(403);
    expect(mockDb.insert).not.toHaveBeenCalled();

    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockDb.query.shiftTemplates.findFirst.mockResolvedValueOnce(null);
    const delRes = await deleteShiftTemplate(
      new NextRequest(`http://localhost/api/shift-templates?id=${templateId}`, {
        method: 'DELETE',
      })
    );
    expect(delRes.status).toBe(404);
    expect(mockDb.update).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO and cross-tenant templateId on POST /api/shift-templates/generate', async () => {
    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: branch1 },
    });
    const empRes = await generateShiftsFromTemplate(
      new NextRequest('http://localhost/api/shift-templates/generate', {
        method: 'POST',
        body: JSON.stringify({
          templateId,
          userIds: ['emp-1'],
          validFrom: '2026-12-01',
          validUntil: '2026-12-07',
        }),
      })
    );
    expect(empRes.status).toBe(403);
    expect(mockDb.insert).not.toHaveBeenCalled();

    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockDb.query.shiftTemplates.findFirst.mockResolvedValueOnce(null);
    const foreignRes = await generateShiftsFromTemplate(
      new NextRequest('http://localhost/api/shift-templates/generate', {
        method: 'POST',
        body: JSON.stringify({
          templateId,
          userIds: ['emp-1'],
          validFrom: '2026-12-01',
          validUntil: '2026-12-07',
        }),
      })
    );
    expect(foreignRes.status).toBe(404);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('enforces execution access and instance ownership on POST /api/smart-links/generate', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'ro-1', role: 'READONLY', companyId: 'tenant-1', branchId: null },
    });
    mockRequireExecutionAccess.mockRejectedValueOnce(ApiError.forbidden('Sin permiso'));

    const res = await generateSmartLink(
      new NextRequest('http://localhost/api/smart-links/generate', {
        method: 'POST',
        body: JSON.stringify({
          instanceId,
          templateId,
        }),
      })
    );
    expect(res.status).toBe(403);
    expect(mockCreateSmartLink).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO and cross-branch GERENTE on GET /api/branches/managers', async () => {
    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: branch1 },
    });
    const empRes = await getBranchManagers(
      new NextRequest('http://localhost/api/branches/managers')
    );
    expect(empRes.status).toBe(403);

    mockRequireAuth.mockResolvedValueOnce({
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    const mgrRes = await getBranchManagers(
      new NextRequest(`http://localhost/api/branches/managers?branchId=${branch2}`)
    );
    expect(mgrRes.status).toBe(403);
    expect(mockGetBranchManagers).not.toHaveBeenCalled();
  });
});
