import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockRequireTenantAuth, mockDb, mockDispatcher } = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  mockDispatcher: {
    sendDocumentExpirationAlert: vi.fn(),
  },
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    requireTenantAuth: mockRequireTenantAuth,
    withTenantAuth: (handler: (req: NextRequest, ctx: { auth: unknown }) => Promise<Response>) => {
      return async (req: NextRequest) => {
        const auth = await mockRequireTenantAuth();
        return handler(req, { auth });
      };
    },
  };
});

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

vi.mock('@/lib/services/notification-dispatcher', () => ({
  NotificationDispatcher: mockDispatcher,
}));

import { GET as searchEmployees } from '@/app/api/employees/search/route';
import { GET as getAudit, POST as postAudit } from '@/app/api/employees/audit/route';
import {
  GET as getExpiringDocs,
  POST as postExpiringDocs,
} from '@/app/api/employees/documents/expiring/route';
import {
  GET as getLifecycle,
  PATCH as patchLifecycle,
  DELETE as deleteLifecycle,
} from '@/app/api/employees/lifecycle/route';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.groupBy = vi.fn().mockResolvedValue(rows);
  chain.orderBy = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockReturnValue(chain);
  chain.offset = vi.fn().mockResolvedValue(rows);
  chain.then = (resolve: (val: unknown[]) => unknown) => Promise.resolve(rows).then(resolve);
  return chain;
}

describe('M09 AF-36 employee ops RBAC and tenant isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.select.mockImplementation(() => makeSelectChain([{ count: 1, id: 'row-1' }]));
    mockDb.insert.mockReturnValue({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: 'new-1' }]),
      }),
    });
    mockDb.update.mockReturnValue({
      set: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: 'onb-1', userId: 'u-1' }]),
        }),
      }),
    });
    mockDb.delete.mockReturnValue({
      where: vi.fn().mockResolvedValue(undefined),
    });
    mockDispatcher.sendDocumentExpirationAlert.mockResolvedValue(undefined);
  });

  it('blocks EMPLEADO from searching the company employee directory', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'emp-1', role: 'EMPLEADO' },
    });

    const req = new NextRequest('http://localhost/api/employees/search?search=ana');
    const res = await searchEmployees(req);
    expect(res.status).toBe(403);
  });

  it('blocks EMPLEADO from reading audit logs and READONLY from creating audit logs', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'emp-1', role: 'EMPLEADO' },
    });
    const getRes = await getAudit(new NextRequest('http://localhost/api/employees/audit'));
    expect(getRes.status).toBe(403);

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'ro-1', role: 'READONLY' },
    });
    const postRes = await postAudit(
      new NextRequest('http://localhost/api/employees/audit', {
        method: 'POST',
        body: JSON.stringify({
          userId: 'emp-1',
          action: 'UPDATE',
          entityType: 'PROFILE',
        }),
      })
    );
    expect(postRes.status).toBe(403);
    expect(mockDb.insert).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO from listing expiring documents and READONLY from dispatching expiration reminders', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'emp-1', role: 'EMPLEADO' },
    });
    const getRes = await getExpiringDocs(
      new NextRequest('http://localhost/api/employees/documents/expiring?days=30')
    );
    expect(getRes.status).toBe(403);

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'ro-1', role: 'READONLY' },
    });
    const postRes = await postExpiringDocs(
      new NextRequest('http://localhost/api/employees/documents/expiring', {
        method: 'POST',
        body: JSON.stringify({ daysBeforeExpiration: 30 }),
      })
    );
    expect(postRes.status).toBe(403);
    expect(mockDispatcher.sendDocumentExpirationAlert).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO from reading another employee lifecycle records', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'emp-1', role: 'EMPLEADO' },
    });

    const res = await getLifecycle(
      new NextRequest('http://localhost/api/employees/lifecycle?userId=emp-2')
    );
    expect(res.status).toBe(403);
  });

  it('blocks READONLY on PATCH/DELETE lifecycle and rejects cross-tenant onboardingId mutations', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'ro-1', role: 'READONLY' },
    });
    const patchRes = await patchLifecycle(
      new NextRequest('http://localhost/api/employees/lifecycle', {
        method: 'PATCH',
        body: JSON.stringify({ onboardingId: 'onb-other', action: 'complete_onboarding' }),
      })
    );
    expect(patchRes.status).toBe(403);
    expect(mockDb.update).not.toHaveBeenCalled();

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      user: { id: 'admin-1', role: 'ADMIN' },
    });
    // Tenant-scoped onboarding lookup returns empty -> must 404 without updating
    mockDb.select.mockImplementationOnce(() => makeSelectChain([]));
    const delRes = await deleteLifecycle(
      new NextRequest('http://localhost/api/employees/lifecycle?onboardingId=onb-other-tenant', {
        method: 'DELETE',
      })
    );
    expect(delRes.status).toBe(404);
    expect(mockDb.update).not.toHaveBeenCalled();
  });
});
