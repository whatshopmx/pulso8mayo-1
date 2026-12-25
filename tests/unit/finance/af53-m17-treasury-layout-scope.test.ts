import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequirePermissionApi,
  mockRequireRoleApi,
  mockAssertBranchOfCompany,
  mockGenerateLayout,
  mockGetPaymentRunDetails,
  mockCreatePaymentRun,
  mockCreateRecurringContract,
  mockListRecurringPayables,
  mockLogDataAccess,
} = vi.hoisted(() => ({
  mockRequirePermissionApi: vi.fn(),
  mockRequireRoleApi: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockGenerateLayout: vi.fn(),
  mockGetPaymentRunDetails: vi.fn(),
  mockCreatePaymentRun: vi.fn(),
  mockCreateRecurringContract: vi.fn(),
  mockListRecurringPayables: vi.fn(),
  mockLogDataAccess: vi.fn(),
}));

vi.mock('@/lib/rbac/abac', () => ({
  requirePermissionApi: mockRequirePermissionApi,
}));

vi.mock('@/lib/rbac/require-role', () => ({
  requireRoleApi: mockRequireRoleApi,
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/services/treasury-service', () => ({
  TreasuryService: {
    generateBankDisbursementLayout: mockGenerateLayout,
    getPaymentRunDetails: mockGetPaymentRunDetails,
    createPaymentRun: mockCreatePaymentRun,
    createRecurringContract: mockCreateRecurringContract,
  },
}));

vi.mock('@/lib/services/recurring-payable-service', () => ({
  listRecurringPayables: mockListRecurringPayables,
  runRecurringPayablesCycle: vi.fn(),
  cancelRecurringPayable: vi.fn(),
}));

vi.mock('@/lib/security/audit', () => ({
  logDataAccess: mockLogDataAccess,
}));

vi.mock('@/lib/db', () => ({
  db: {},
}));

import { GET as getBankLayout } from '@/app/api/finance/treasury/runs/[id]/layout/route';
import { POST as postTreasury } from '@/app/api/finance/treasury/route';
import { GET as getPaymentRun } from '@/app/api/finance/treasury/runs/[id]/route';
import { GET as getRecurringPayables } from '@/app/api/finance/recurring-payables/route';
import { ApiError } from '@/lib/api/error';

describe('AF-53 M17 treasury layout functional profile & branch/tenant scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const run1 = '33333333-3333-4333-8333-333333333333';
  const supplier1 = '44444444-4444-4444-8444-444444444444';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockGenerateLayout.mockResolvedValue({ csv: 'CLABE', recordCount: 1, excludedCount: 0 });
    mockGetPaymentRunDetails.mockResolvedValue({
      run: { id: run1, companyId: 'tenant-1', branchId: branch2 },
      items: [],
    });
    mockCreatePaymentRun.mockResolvedValue({ id: run1 });
    mockCreateRecurringContract.mockResolvedValue({ id: 'rc-1' });
    mockListRecurringPayables.mockResolvedValue([]);
    mockLogDataAccess.mockResolvedValue(undefined);
  });

  it('blocks ADMIN with RH or COMPRAS functionalProfile on GET /api/finance/treasury/runs/[id]/layout', async () => {
    for (const functionalProfile of ['RH', 'COMPRAS'] as const) {
      mockRequireRoleApi.mockResolvedValueOnce({
        user: { id: 'u-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null, functionalProfile },
      });
      const res = await getBankLayout(
        new NextRequest(`http://localhost/api/finance/treasury/runs/${run1}/layout?format=SPEI_CSV`),
        { params: Promise.resolve({ id: run1 }) }
      );
      expect(res.status).toBe(403);
      expect(mockGenerateLayout).not.toHaveBeenCalled();
    }
  });

  it('blocks GERENTE cross-branch and foreign branchId on POST /api/finance/treasury', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    const contractCrossRes = await postTreasury(
      new NextRequest('http://localhost/api/finance/treasury', {
        method: 'POST',
        body: JSON.stringify({
          action: 'CREATE_RECURRING_CONTRACT',
          payload: {
            branchId: branch2,
            supplierId: supplier1,
            title: 'Renta',
            contractType: 'RENTA',
            baseAmountCents: 100000,
            startDate: '2026-12-01',
          },
        }),
      })
    );
    expect(contractCrossRes.status).toBe(403);
    expect(mockCreateRecurringContract).not.toHaveBeenCalled();

    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'admin-1', userCompanyId: 'tenant-1', userRole: 'ADMIN', userBranchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const runForeignRes = await postTreasury(
      new NextRequest('http://localhost/api/finance/treasury', {
        method: 'POST',
        body: JSON.stringify({
          action: 'CREATE_PAYMENT_RUN',
          payload: {
            title: 'Corrida',
            runDate: '2026-12-24',
            branchId: branch2,
          },
        }),
      })
    );
    expect(runForeignRes.status).toBe(400);
    expect(mockCreatePaymentRun).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch on GET /api/finance/treasury/runs/[id]', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });

    const res = await getPaymentRun(
      new NextRequest(`http://localhost/api/finance/treasury/runs/${run1}`),
      { params: Promise.resolve({ id: run1 }) }
    );
    expect(res.status).toBe(403);
  });

  it('enforces branch scope on GET /api/finance/recurring-payables', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    const crossRes = await getRecurringPayables(
      new NextRequest(`http://localhost/api/finance/recurring-payables?branchId=${branch2}`)
    );
    expect(crossRes.status).toBe(403);
    expect(mockListRecurringPayables).not.toHaveBeenCalled();

    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    const ownRes = await getRecurringPayables(
      new NextRequest('http://localhost/api/finance/recurring-payables')
    );
    expect(ownRes.status).toBe(200);
    expect(mockListRecurringPayables).toHaveBeenCalledWith({
      companyId: 'tenant-1',
      branchId: branch1,
    });
  });
});
