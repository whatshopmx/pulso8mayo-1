import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequirePermissionApi,
  mockAssertBranchOfCompany,
  mockGetPayrollRuns,
  mockValidatePayrollPreStamping,
  mockReadApprovedPayrollSnapshot,
  mockBuildPayrollSnapshotCsv,
} = vi.hoisted(() => ({
  mockRequirePermissionApi: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockGetPayrollRuns: vi.fn(),
  mockValidatePayrollPreStamping: vi.fn(),
  mockReadApprovedPayrollSnapshot: vi.fn(),
  mockBuildPayrollSnapshotCsv: vi.fn(),
}));

vi.mock('@/lib/rbac/abac', () => ({
  requirePermissionApi: mockRequirePermissionApi,
}));

vi.mock('@/lib/branch-scope', () => ({
  assertBranchOfCompany: mockAssertBranchOfCompany,
}));

vi.mock('@/lib/services/payroll-service', () => ({
  getPayrollRuns: mockGetPayrollRuns,
  validatePayrollPreStamping: mockValidatePayrollPreStamping,
}));

vi.mock('@/lib/services/payroll-snapshot-service', () => ({
  readApprovedPayrollSnapshot: mockReadApprovedPayrollSnapshot,
  buildPayrollSnapshotCsv: mockBuildPayrollSnapshotCsv,
}));

vi.mock('@/lib/db', () => ({
  db: {
    select: vi.fn(),
  },
}));

import { GET as getPayrollRunsRoute } from '@/app/api/payroll/route';
import { POST as exportPayrollRoute } from '@/app/api/payroll/export/route';
import { POST as validatePayrollRoute } from '@/app/api/payroll/validate/route';
import { ApiError } from '@/lib/api/error';

describe('M10 AF-40 payroll endpoints enforce payroll resource ABAC and branch ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermissionApi.mockResolvedValue({
      ctx: {
        userId: 'admin-1',
        userCompanyId: 'tenant-1',
        userRole: 'ADMIN',
      },
    });
    mockGetPayrollRuns.mockResolvedValue([]);
    mockValidatePayrollPreStamping.mockResolvedValue({ valid: true, errors: [] });
    mockReadApprovedPayrollSnapshot.mockResolvedValue({
      runId: '11111111-1111-4111-8111-111111111111',
      snapshotVersion: 1,
      header: { periodStart: '2026-12-01', periodEnd: '2026-12-15' },
      lines: [],
    });
    mockBuildPayrollSnapshotCsv.mockReturnValue('col1,col2\n');
    mockAssertBranchOfCompany.mockRejectedValue(
      ApiError.forbidden('La sucursal no pertenece a tu empresa.')
    );
  });

  it('requires payroll:read (SENSITIVE) on GET /api/payroll instead of generic reports:read', async () => {
    const res = await getPayrollRunsRoute(new NextRequest('http://localhost/api/payroll'));
    expect(res.status).toBe(200);
    expect(mockRequirePermissionApi).toHaveBeenCalledWith(
      'payroll',
      'read',
      expect.objectContaining({ classification: 'SENSITIVE' })
    );
  });

  it('requires payroll:read (SENSITIVE, EXPORT) on POST /api/payroll/export', async () => {
    const runId = '11111111-1111-4111-8111-111111111111';
    const res = await exportPayrollRoute(
      new NextRequest('http://localhost/api/payroll/export', {
        method: 'POST',
        body: JSON.stringify({ runId }),
      })
    );
    expect(res.status).toBe(200);
    expect(mockRequirePermissionApi).toHaveBeenCalledWith(
      'payroll',
      'read',
      expect.objectContaining({
        classification: 'SENSITIVE',
        audit: expect.objectContaining({ action: 'EXPORT' }),
      })
    );
  });

  it('validates branch ownership via assertBranchOfCompany on POST /api/payroll/validate', async () => {
    const foreignBranchId = '22222222-2222-4222-8222-222222222222';
    const res = await validatePayrollRoute(
      new NextRequest('http://localhost/api/payroll/validate', {
        method: 'POST',
        body: JSON.stringify({
          startDate: '2026-12-01',
          endDate: '2026-12-15',
          branchId: foreignBranchId,
        }),
      })
    );
    expect(res.status).toBe(403);
    expect(mockAssertBranchOfCompany).toHaveBeenCalledWith('tenant-1', foreignBranchId);
    expect(mockValidatePayrollPreStamping).not.toHaveBeenCalled();
  });
});
