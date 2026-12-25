import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequireTenantAuth,
  mockRequirePermissionApi,
  mockAssertBranchOfCompany,
  mockConsolidateRequisitionsForCedis,
  mockGetBatchesForCut,
  mockSaveBatches,
  mockIsR2Configured,
  mockDb,
} = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockRequirePermissionApi: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockConsolidateRequisitionsForCedis: vi.fn(),
  mockGetBatchesForCut: vi.fn(),
  mockSaveBatches: vi.fn(),
  mockIsR2Configured: vi.fn(),
  mockDb: {
    select: vi.fn(),
  },
}));

vi.mock('@/lib/api/with-auth', () => ({
  requireTenantAuth: mockRequireTenantAuth,
}));

vi.mock('@/lib/rbac/abac', () => ({
  requirePermissionApi: mockRequirePermissionApi,
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/services/cedis-consolidation-service', () => ({
  consolidateRequisitionsForCedis: mockConsolidateRequisitionsForCedis,
}));

vi.mock('@/lib/services/tpv-batch-service', () => ({
  TpvBatchService: {
    getBatchesForCut: mockGetBatchesForCut,
    saveBatches: mockSaveBatches,
  },
}));

vi.mock('@/lib/storage/r2-client', () => ({
  isR2Configured: mockIsR2Configured,
  uploadToR2: vi.fn(),
  generateFileKey: vi.fn(),
  generatePresignedUrl: vi.fn(),
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import { POST as consolidateCedis } from '@/app/api/inventory/production/cedis-consolidate/route';
import { GET as getCutBatches, POST as saveCutBatches } from '@/app/api/sales/cuts/[id]/batches/route';
import { POST as uploadBatchVoucher } from '@/app/api/sales/cuts/[id]/batches/upload/route';
import { ApiError } from '@/lib/api/error';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('AF-52 M12 CEDIS consolidation & M18 sales cut TPV batches scope/tenant', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const cut1 = '33333333-3333-4333-8333-333333333333';
  const terminal1 = '44444444-4444-4444-8444-444444444444';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockConsolidateRequisitionsForCedis.mockResolvedValue({ ordersCreated: 1 });
    mockGetBatchesForCut.mockResolvedValue({ batches: [] });
    mockSaveBatches.mockResolvedValue({ batches: [] });
    mockIsR2Configured.mockReturnValue(false);
    mockDb.select.mockImplementation(() => makeSelectChain([]));
  });

  it('denies batch access to a manager when the context omits the branch',async()=>{
    mockRequirePermissionApi.mockResolvedValue({ctx:{userId:'manager',userCompanyId:'tenant-1',userRole:'GERENTE'}});
    mockDb.select.mockImplementation(()=>makeSelectChain([{id:cut1,branchId:branch1}]));
    const response=await getCutBatches(new NextRequest(`http://localhost/api/sales/cuts/${cut1}/batches`),{params:Promise.resolve({id:cut1})});
    expect(response.status).toBe(403);expect(mockGetBatchesForCut).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch and foreign branchId on POST /api/inventory/production/cedis-consolidate', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const mgrRes = await consolidateCedis(
      new NextRequest('http://localhost/api/inventory/production/cedis-consolidate', {
        method: 'POST',
        body: JSON.stringify({ cedisBranchId: branch2 }),
      })
    );
    expect(mgrRes.status).toBe(403);
    expect(mockConsolidateRequisitionsForCedis).not.toHaveBeenCalled();

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await consolidateCedis(
      new NextRequest('http://localhost/api/inventory/production/cedis-consolidate', {
        method: 'POST',
        body: JSON.stringify({ cedisBranchId: branch2 }),
      })
    );
    expect(foreignRes.status).toBe(400);
    expect(mockConsolidateRequisitionsForCedis).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch GET and POST on /api/sales/cuts/[id]/batches', async () => {
    mockRequirePermissionApi.mockResolvedValue({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    mockDb.select.mockImplementation(() => makeSelectChain([{ id: cut1, branchId: branch2 }]));

    const getRes = await getCutBatches(
      new NextRequest(`http://localhost/api/sales/cuts/${cut1}/batches`),
      { params: Promise.resolve({ id: cut1 }) }
    );
    expect(getRes.status).toBe(403);
    expect(mockGetBatchesForCut).not.toHaveBeenCalled();

    const postRes = await saveCutBatches(
      new NextRequest(`http://localhost/api/sales/cuts/${cut1}/batches`, {
        method: 'POST',
        body: JSON.stringify({
          batches: [{ terminalId: terminal1, batchNumber: 'L-01', cardAmountCents: 10000 }],
        }),
      }),
      { params: Promise.resolve({ id: cut1 }) }
    );
    expect(postRes.status).toBe(403);
    expect(mockSaveBatches).not.toHaveBeenCalled();
  });

  it('blocks foreign-tenant cut and GERENTE cross-branch on POST /api/sales/cuts/[id]/batches/upload', async () => {
    const makeFormReq = (id: string) => {
      const form = new FormData();
      form.append('file', new File(['img'], 'voucher.jpg', { type: 'image/jpeg' }));
      return new NextRequest(`http://localhost/api/sales/cuts/${id}/batches/upload`, {
        method: 'POST',
        body: form,
      });
    };

    // Foreign tenant cut -> 404
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'admin-1', userCompanyId: 'tenant-1', userRole: 'ADMIN', userBranchId: null },
    });
    mockDb.select.mockImplementationOnce(() => makeSelectChain([]));
    const foreignRes = await uploadBatchVoucher(makeFormReq(cut1), {
      params: Promise.resolve({ id: cut1 }),
    });
    expect(foreignRes.status).toBe(404);

    // GERENTE cross-branch -> 403
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    mockDb.select.mockImplementationOnce(() => makeSelectChain([{ id: cut1, branchId: branch2 }]));
    const crossRes = await uploadBatchVoucher(makeFormReq(cut1), {
      params: Promise.resolve({ id: cut1 }),
    });
    expect(crossRes.status).toBe(403);
  });
});
