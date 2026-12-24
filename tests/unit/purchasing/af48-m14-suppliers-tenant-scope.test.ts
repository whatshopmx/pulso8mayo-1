import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequireTenantAuth,
  mockAssertBranchOfCompany,
  mockWithCompanyContext,
  mockAuditLog,
  mockUpdateSupplierPaymentTerms,
} = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockWithCompanyContext: vi.fn(),
  mockAuditLog: vi.fn(),
  mockUpdateSupplierPaymentTerms: vi.fn(),
}));

vi.mock('@/lib/api/with-auth', () => ({
  requireTenantAuth: mockRequireTenantAuth,
}));

vi.mock('@/lib/db', () => ({
  db: {},
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/db/tenant-context', () => ({
  withCompanyContext: mockWithCompanyContext,
}));

vi.mock('@/lib/services/audit-service', () => ({
  AuditService: {
    logInventoryAction: mockAuditLog,
  },
}));

vi.mock('@/lib/services/accounts-payable-service', () => ({
  updateSupplierPaymentTerms: mockUpdateSupplierPaymentTerms,
}));

import { POST as createSupplier } from '@/app/api/inventory/suppliers/route';
import { PATCH as patchSupplier } from '@/app/api/inventory/suppliers/[id]/route';
import { POST as linkSupplierItem } from '@/app/api/inventory/suppliers/[id]/items/route';
import { GET as getSupplierMetrics } from '@/app/api/inventory/suppliers/[id]/metrics/route';
import { ApiError } from '@/lib/api/error';

function makeTxMock(options: {
  existingSupplier?: Record<string, unknown> | null;
  selectRows?: unknown[][];
} = {}) {
  const selectQueue = [...(options.selectRows ?? [])];
  const insertReturning = vi.fn().mockResolvedValue([{ id: 'new-1' }]);
  const insertOnConflict = vi.fn().mockReturnValue({ returning: insertReturning });
  const insertValues = vi.fn().mockReturnValue({
    returning: insertReturning,
    onConflictDoUpdate: insertOnConflict,
  });
  const updateReturning = vi.fn().mockResolvedValue([{ id: 'sup-1' }]);
  const updateWhere = vi.fn().mockReturnValue({ returning: updateReturning });
  const updateSet = vi.fn().mockReturnValue({ where: updateWhere });

  const tx = {
    query: {
      suppliers: {
        findFirst: vi.fn().mockResolvedValue(options.existingSupplier ?? null),
      },
    },
    select: vi.fn().mockImplementation(() => {
      const rows = selectQueue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      chain.from = vi.fn().mockReturnValue(chain);
      chain.where = vi.fn().mockReturnValue(chain);
      chain.orderBy = vi.fn().mockResolvedValue(rows);
      chain.limit = vi.fn().mockResolvedValue(rows);
      return chain;
    }),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
    update: vi.fn().mockReturnValue({ set: updateSet }),
  };

  return { tx, insertValues, updateSet };
}

describe('AF-48 M14 suppliers cross-tenant ownership & metrics branch scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const supplier1 = '33333333-3333-4333-8333-333333333333';
  const foreignPayee = '44444444-4444-4444-8444-444444444444';
  const foreignItem = '55555555-5555-4555-8555-555555555555';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
  });

  it('rejects foreign-tenant payeeId on POST /api/inventory/suppliers', async () => {
    const { tx, insertValues } = makeTxMock({ selectRows: [[]] });
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await createSupplier(
      new NextRequest('http://localhost/api/inventory/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: 'Proveedor X', payeeId: foreignPayee }),
      })
    );
    expect(res.status).toBe(400);
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('rejects foreign-tenant payeeId on PATCH /api/inventory/suppliers/[id]', async () => {
    const { tx, updateSet } = makeTxMock({
      existingSupplier: { id: supplier1, companyId: 'tenant-1', paymentTermsDays: 15 },
      selectRows: [[]],
    });
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await patchSupplier(
      new NextRequest(`http://localhost/api/inventory/suppliers/${supplier1}`, {
        method: 'PATCH',
        body: JSON.stringify({ payeeId: foreignPayee }),
      }),
      { params: Promise.resolve({ id: supplier1 }) }
    );
    expect(res.status).toBe(400);
    expect(updateSet).not.toHaveBeenCalled();
  });

  it('rejects foreign-tenant supplierId or itemId on POST /api/inventory/suppliers/[id]/items', async () => {
    const { tx, insertValues } = makeTxMock({ selectRows: [[], []] });
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const res = await linkSupplierItem(
      new NextRequest(`http://localhost/api/inventory/suppliers/${supplier1}/items`, {
        method: 'POST',
        body: JSON.stringify({ itemId: foreignItem, price: 25 }),
      }),
      { params: Promise.resolve({ id: supplier1 }) }
    );
    expect(res.status).toBe(404);
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch and foreign branchId on GET /api/inventory/suppliers/[id]/metrics', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const mgrRes = await getSupplierMetrics(
      new NextRequest(`http://localhost/api/inventory/suppliers/${supplier1}/metrics?branchId=${branch2}`),
      { params: Promise.resolve({ id: supplier1 }) }
    );
    expect(mgrRes.status).toBe(403);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await getSupplierMetrics(
      new NextRequest(`http://localhost/api/inventory/suppliers/${supplier1}/metrics?branchId=${branch2}`),
      { params: Promise.resolve({ id: supplier1 }) }
    );
    expect(foreignRes.status).toBe(400);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });
});
