import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequireTenantAuth,
  mockAssertBranchOfCompany,
  mockWithCompanyContext,
  mockGetInvoiceDetail,
  mockAssociateToReceiving,
  mockApproveMatchException,
  mockParseCFDI,
} = vi.hoisted(() => ({
  mockRequireTenantAuth: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockWithCompanyContext: vi.fn(),
  mockGetInvoiceDetail: vi.fn(),
  mockAssociateToReceiving: vi.fn(),
  mockApproveMatchException: vi.fn(),
  mockParseCFDI: vi.fn(),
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

vi.mock('@/lib/services/invoice-matching-service', () => ({
  InvoiceMatchingService: {
    getInvoiceDetail: mockGetInvoiceDetail,
    associateToReceiving: mockAssociateToReceiving,
    approveMatchException: mockApproveMatchException,
  },
}));

vi.mock('@/lib/services/cfdi-parser', () => ({
  CFDIParserService: {
    parse: mockParseCFDI,
  },
}));

import { GET as getInvoices } from '@/app/api/inventory/invoices/route';
import { PATCH as patchInvoice } from '@/app/api/inventory/invoices/[id]/route';
import { POST as approveMatchException } from '@/app/api/inventory/invoices/[id]/approve-exception/route';
import { POST as uploadInvoice } from '@/app/api/inventory/invoices/upload/route';
import { ApiError } from '@/lib/api/error';

function makeSelectTx(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.leftJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.orderBy = vi.fn().mockResolvedValue(rows);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return {
    select: vi.fn().mockReturnValue(chain),
  };
}

describe('AF-49 M15 inventory invoices tenant isolation & branch scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const invoice1 = '33333333-3333-4333-8333-333333333333';
  const receiving1 = '44444444-4444-4444-8444-444444444444';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockGetInvoiceDetail.mockResolvedValue({
      invoice: { id: invoice1, companyId: 'tenant-1', branchId: branch2 },
    });
    mockAssociateToReceiving.mockResolvedValue({ invoice: { id: invoice1 } });
    mockApproveMatchException.mockResolvedValue({ id: invoice1, matchStatus: 'EXCEPTION_APPROVED' });
    mockParseCFDI.mockReturnValue({ uuid: 'CFDI-UUID-1', conceptos: [], subTotal: 100, total: 116, fecha: '2026-12-20', rfcEmisor: 'AAA010101AAA', rfcReceptor: 'BBB010101BBB' });
    mockWithCompanyContext.mockImplementation(async (_ctx, fn) => fn(makeSelectTx([])));
  });

  it('blocks GERENTE cross-branch detail and list queries on GET /api/inventory/invoices', async () => {
    mockRequireTenantAuth.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const detailRes = await getInvoices(
      new NextRequest(`http://localhost/api/inventory/invoices?id=${invoice1}`)
    );
    expect(detailRes.status).toBe(403);

    const listRes = await getInvoices(
      new NextRequest(`http://localhost/api/inventory/invoices?branchId=${branch2}`)
    );
    expect(listRes.status).toBe(403);
  });

  it('blocks cross-tenant IDOR and GERENTE cross-branch on PATCH /api/inventory/invoices/[id]', async () => {
    // Cross-tenant: invoice does not belong to tenant-1
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockGetInvoiceDetail.mockResolvedValueOnce(null);

    const foreignRes = await patchInvoice(
      new NextRequest(`http://localhost/api/inventory/invoices/${invoice1}`, {
        method: 'PATCH',
        body: JSON.stringify({ receivingReportId: receiving1 }),
      }),
      { params: Promise.resolve({ id: invoice1 }) }
    );
    expect(foreignRes.status).toBe(404);
    expect(mockAssociateToReceiving).not.toHaveBeenCalled();

    // GERENTE cross-branch: invoice belongs to branch2
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    mockGetInvoiceDetail.mockResolvedValueOnce({
      invoice: { id: invoice1, companyId: 'tenant-1', branchId: branch2 },
    });

    const crossBranchRes = await patchInvoice(
      new NextRequest(`http://localhost/api/inventory/invoices/${invoice1}`, {
        method: 'PATCH',
        body: JSON.stringify({ receivingReportId: receiving1 }),
      }),
      { params: Promise.resolve({ id: invoice1 }) }
    );
    expect(crossBranchRes.status).toBe(403);
    expect(mockAssociateToReceiving).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch on POST /api/inventory/invoices/[id]/approve-exception', async () => {
    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const res = await approveMatchException(
      new NextRequest(`http://localhost/api/inventory/invoices/${invoice1}/approve-exception`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Autorizado por gerencia' }),
      }),
      { params: Promise.resolve({ id: invoice1 }) }
    );
    expect(res.status).toBe(403);
    expect(mockApproveMatchException).not.toHaveBeenCalled();
  });

  it('blocks GERENTE cross-branch and foreign branchId on POST /api/inventory/invoices/upload', async () => {
    const makeFormReq = (branchId: string) => {
      const form = new FormData();
      form.append('file', new File(['<xml/>'], 'cfdi.xml', { type: 'application/xml' }));
      form.append('destination', 'INVENTORY_PURCHASE');
      form.append('branchId', branchId);
      return new NextRequest('http://localhost/api/inventory/invoices/upload', {
        method: 'POST',
        body: form,
      });
    };

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    const crossRes = await uploadInvoice(makeFormReq(branch2));
    expect(crossRes.status).toBe(403);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();

    mockRequireTenantAuth.mockResolvedValueOnce({
      tenantId: 'tenant-1',
      branchId: null,
      user: { id: 'admin-1', role: 'ADMIN', branchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await uploadInvoice(makeFormReq(branch2));
    expect(foreignRes.status).toBe(400);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });
});
