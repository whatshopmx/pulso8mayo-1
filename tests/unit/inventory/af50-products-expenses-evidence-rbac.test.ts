import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequireAuth,
  mockRequireTenant,
  mockAuthContext,
  mockWithCompanyContext,
  mockListItemSuppliers,
  mockIsR2Configured,
} = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockRequireTenant: vi.fn(),
  mockAuthContext: vi.fn(),
  mockWithCompanyContext: vi.fn(),
  mockListItemSuppliers: vi.fn(),
  mockIsR2Configured: vi.fn(),
}));

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: mockRequireAuth,
  requireTenant: mockRequireTenant,
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    withTenantAuth: (handler: (req: NextRequest, ctx: { auth: unknown; params?: unknown }) => Promise<Response>) => {
      return async (req: NextRequest, routeCtx?: { params?: unknown }) => {
        try {
          const auth = await mockAuthContext();
          return await handler(req, { auth, params: routeCtx?.params });
        } catch (err: unknown) {
          const status = typeof err === 'object' && err !== null && 'statusCode' in err ? Number((err as { statusCode: number }).statusCode) : 500;
          return new Response(JSON.stringify({ error: err instanceof Error ? err.message : 'Error' }), { status });
        }
      };
    },
    withRoleAuth: (roles: string[], handler: (req: NextRequest, ctx: { auth: unknown; params?: unknown }) => Promise<Response>) => {
      return async (req: NextRequest, routeCtx?: { params?: unknown }) => {
        const auth = await mockAuthContext();
        if (!roles.includes((auth as { user: { role: string } }).user.role)) {
          return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 });
        }
        return handler(req, { auth, params: routeCtx?.params });
      };
    },
  };
});

vi.mock('@/lib/db', () => ({
  db: {},
}));

vi.mock('@/lib/db/tenant-context', () => ({
  withCompanyContext: mockWithCompanyContext,
}));

vi.mock('@/lib/services/supplier-preference-service', () => ({
  listItemSuppliers: mockListItemSuppliers,
  setPrimarySupplier: vi.fn(),
  addAlternateSupplier: vi.fn(),
  clearSupplierPreference: vi.fn(),
}));

vi.mock('@/lib/storage/r2-client', () => ({
  isR2Configured: mockIsR2Configured,
  uploadToR2: vi.fn(),
  generateFileKey: vi.fn(),
  generatePresignedUrl: vi.fn(),
}));

import { POST as uploadExpenseEvidence } from '@/app/api/expenses/evidence/route';
import { POST as createProduct } from '@/app/api/inventory/products/route';
import { PATCH as patchProduct } from '@/app/api/inventory/products/[id]/route';
import { GET as getProductSuppliers } from '@/app/api/inventory/products/[id]/suppliers/route';

function makeTxMock(selectRows: unknown[][] = []) {
  const queue = [...selectRows];
  const insertReturning = vi.fn().mockResolvedValue([{ id: 'prod-1' }]);
  const insertValues = vi.fn().mockReturnValue({ returning: insertReturning });
  const updateReturning = vi.fn().mockResolvedValue([{ id: 'prod-1' }]);
  const updateWhere = vi.fn().mockReturnValue({ returning: updateReturning });
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });

  const tx = {
    query: {
      inventoryItems: {
        findFirst: vi.fn().mockResolvedValue({ id: 'prod-1', companyId: 'tenant-1', lastCost: 100, isHighValue: false }),
      },
    },
    select: vi.fn().mockImplementation(() => {
      const rows = queue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      chain.from = vi.fn().mockReturnValue(chain);
      chain.where = vi.fn().mockReturnValue(chain);
      chain.limit = vi.fn().mockResolvedValue(rows);
      return chain;
    }),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
    update: vi.fn().mockReturnValue({ set: updateSet }),
  };

  return { tx, insertValues, updateSet };
}

describe('AF-50 M13 products & M16 expense evidence RBAC & cross-tenant supplier ownership', () => {
  const product1 = '11111111-1111-4111-8111-111111111111';
  const foreignSupplier = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireTenant.mockResolvedValue({ id: 'tenant-1', branchId: null });
    mockRequireAuth.mockResolvedValue({
      user: { id: 'admin-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null },
    });
    mockListItemSuppliers.mockResolvedValue([{ supplierId: 'sup-1' }]);
    mockIsR2Configured.mockReturnValue(false);
  });

  it('blocks EMPLEADO and READONLY from uploading on POST /api/expenses/evidence', async () => {
    for (const role of ['EMPLEADO', 'READONLY'] as const) {
      mockAuthContext.mockResolvedValueOnce({
        tenantId: 'tenant-1',
        branchId: null,
        user: { id: 'u-1', role, branchId: null },
      });
      const form = new FormData();
      form.append('file', new File(['img'], 'ticket.jpg', { type: 'image/jpeg' }));
      const res = await uploadExpenseEvidence(
        new NextRequest('http://localhost/api/expenses/evidence', { method: 'POST', body: form })
      );
      expect(res.status).toBe(403);
    }
  });

  it('rejects foreign-tenant supplierId on POST /api/inventory/products', async () => {
    const { tx, insertValues } = makeTxMock([[]]);
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await createProduct(
      new NextRequest('http://localhost/api/inventory/products', {
        method: 'POST',
        body: JSON.stringify({ name: 'Leche', supplierId: foreignSupplier }),
      })
    );
    expect(res.status).toBe(400);
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('rejects foreign-tenant supplierId on PATCH /api/inventory/products/[id]', async () => {
    const { tx, updateSet } = makeTxMock([[]]);
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await patchProduct(
      new NextRequest(`http://localhost/api/inventory/products/${product1}`, {
        method: 'PATCH',
        body: JSON.stringify({ supplierId: foreignSupplier }),
      }),
      { params: Promise.resolve({ id: product1 }) }
    );
    expect(res.status).toBe(400);
    expect(updateSet).not.toHaveBeenCalled();
  });

  it('enforces RBAC and functional profile on GET /api/inventory/products/[id]/suppliers', async () => {
    mockAuthContext.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'rh-1', role: 'ADMIN', functionalProfile: 'RH', branchId: null },
    });
    const rhRes = await getProductSuppliers(
      new NextRequest(`http://localhost/api/inventory/products/${product1}/suppliers`),
      { params: Promise.resolve({ id: product1 }) } as never
    );
    expect(rhRes.status).toBe(403);
    expect(mockListItemSuppliers).not.toHaveBeenCalled();

    mockAuthContext.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'emp-1', role: 'EMPLEADO', branchId: null },
    });
    const empRes = await getProductSuppliers(
      new NextRequest(`http://localhost/api/inventory/products/${product1}/suppliers`),
      { params: Promise.resolve({ id: product1 }) } as never
    );
    expect(empRes.status).toBe(403);
    expect(mockListItemSuppliers).not.toHaveBeenCalled();
  });
});
