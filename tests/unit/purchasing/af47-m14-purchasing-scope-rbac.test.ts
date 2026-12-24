import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequireTenantAuth,
  mockAssertBranchOfCompany,
  mockListPOs,
  mockListRequisitions,
  mockCreatePO,
  mockCreateRequisition,
  mockGetPO,
  mockApprovePO,
  mockCalculateScorecard,
  mockDb,
} = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockListPOs: vi.fn(),
  mockListRequisitions: vi.fn(),
  mockCreatePO: vi.fn(),
  mockCreateRequisition: vi.fn(),
  mockGetPO: vi.fn(),
  mockApprovePO: vi.fn(),
  mockCalculateScorecard: vi.fn(),
  mockDb: {
    select: vi.fn(),
  },
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    requireTenantAuth: mockRequireTenantAuth,
  };
});

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: vi.fn().mockResolvedValue({ user: { id: 'legacy-1', role: 'ADMIN', branchId: null } }),
  requireTenant: vi.fn().mockResolvedValue({ id: 'tenant-1', branchId: null }),
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/services/purchase-order-service', () => ({
  PurchaseOrderService: {
    listPOs: mockListPOs,
    listRequisitions: mockListRequisitions,
    createPO: mockCreatePO,
    createRequisition: mockCreateRequisition,
    getPO: mockGetPO,
    approvePO: mockApprovePO,
  },
}));

vi.mock('@/lib/services/supplier-scorecard-service', () => ({
  SupplierScorecardService: {
    calculateScorecard: mockCalculateScorecard,
  },
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import { GET as listPurchaseOrders, POST as createPurchaseOrder } from '@/app/api/inventory/purchase-orders/route';
import { GET as getPurchaseOrder, PATCH as patchPurchaseOrder } from '@/app/api/inventory/purchase-orders/[id]/route';
import { GET as getSupplierScorecard } from '@/app/api/inventory/suppliers/[id]/scorecard/route';
import { GET as getSupplierVariance } from '@/app/api/inventory/supplier-variance/route';
import { ApiError } from '@/lib/api/error';

function makeVarianceSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('AF-47 M14 purchasing orders, scorecard & supplier variance RBAC/branch scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const supplier1 = '33333333-3333-4333-8333-333333333333';
  const item1 = '44444444-4444-4444-8444-444444444444';
  const po1 = '55555555-5555-4555-8555-555555555555';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockListPOs.mockResolvedValue({ orders: [], total: 0 });
    mockListRequisitions.mockResolvedValue([]);
    mockCreatePO.mockResolvedValue({ id: po1 });
    mockCreateRequisition.mockResolvedValue({ id: 'req-1' });
    mockGetPO.mockResolvedValue({ id: po1, companyId: 'tenant-1', branchId: branch2, status: 'PENDING_APPROVAL' });
    mockApprovePO.mockResolvedValue({ id: po1, status: 'APPROVED' });
    mockCalculateScorecard.mockResolvedValue({ overallScore: 95 });
    mockDb.select.mockImplementation(() => makeVarianceSelectChain([]));
  });

  it('blocks GERENTE cross-branch read and write on /api/inventory/purchase-orders', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const getRes = await listPurchaseOrders(
      new NextRequest(`http://localhost/api/inventory/purchase-orders?branchId=${branch2}`)
    );
    expect(getRes.status).toBe(403);
    expect(mockListPOs).not.toHaveBeenCalled();

    const postRes = await createPurchaseOrder(
      new NextRequest('http://localhost/api/inventory/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          type: 'requisition',
          branchId: branch2,
          items: [{ itemId: item1, requestedQuantity: 5 }],
        }),
      })
    );
    expect(postRes.status).toBe(403);
    expect(mockCreateRequisition).not.toHaveBeenCalled();

    // ADMIN with foreign-tenant branchId is rejected by assertBranchOfCompany
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await listPurchaseOrders(
      new NextRequest(`http://localhost/api/inventory/purchase-orders?branchId=${branch2}`)
    );
    expect(foreignRes.status).toBe(400);
    expect(mockListPOs).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch GET and PATCH on /api/inventory/purchase-orders/[id]', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const getRes = await getPurchaseOrder(
      new NextRequest(`http://localhost/api/inventory/purchase-orders/${po1}`),
      { params: Promise.resolve({ id: po1 }) }
    );
    expect(getRes.status).toBe(403);

    const patchRes = await patchPurchaseOrder(
      new NextRequest(`http://localhost/api/inventory/purchase-orders/${po1}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'approve' }),
      }),
      { params: Promise.resolve({ id: po1 }) }
    );
    expect(patchRes.status).toBe(403);
    expect(mockApprovePO).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch and foreign branchId on GET /api/inventory/suppliers/[id]/scorecard', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const mgrRes = await getSupplierScorecard(
      new NextRequest(`http://localhost/api/inventory/suppliers/${supplier1}/scorecard?branchId=${branch2}`),
      { params: Promise.resolve({ id: supplier1 }) }
    );
    expect(mgrRes.status).toBe(403);
    expect(mockCalculateScorecard).not.toHaveBeenCalled();

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await getSupplierScorecard(
      new NextRequest(`http://localhost/api/inventory/suppliers/${supplier1}/scorecard?branchId=${branch2}`),
      { params: Promise.resolve({ id: supplier1 }) }
    );
    expect(foreignRes.status).toBe(400);
    expect(mockCalculateScorecard).not.toHaveBeenCalled();
  });

  it('enforces functional profile RBAC and branch scope on GET /api/inventory/supplier-variance', async () => {
    // ADMIN with RH functional profile must be denied suppliers:read
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'rh-1', role: 'ADMIN', functionalProfile: 'RH', branchId: null },
    });
    const rhRes = await getSupplierVariance(
      new NextRequest('http://localhost/api/inventory/supplier-variance')
    );
    expect(rhRes.status).toBe(403);
    expect(mockDb.select).not.toHaveBeenCalled();

    // GERENTE requesting another branch must be rejected 403
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    const crossRes = await getSupplierVariance(
      new NextRequest(`http://localhost/api/inventory/supplier-variance?branchId=${branch2}`)
    );
    expect(crossRes.status).toBe(403);
    expect(mockDb.select).not.toHaveBeenCalled();
  });
});
