import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequirePermissionApi,
  mockAssertBranchOfCompany,
  mockPrevisualizarAguinaldo,
  mockExecuteAguinaldoRun,
} = vi.hoisted(() => ({
  mockRequirePermissionApi: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockPrevisualizarAguinaldo: vi.fn(),
  mockExecuteAguinaldoRun: vi.fn(),
}));

vi.mock('@/lib/rbac/abac', () => ({
  requirePermissionApi: mockRequirePermissionApi,
}));

vi.mock('@/lib/branch-scope', () => ({
  assertBranchOfCompany: mockAssertBranchOfCompany,
}));

vi.mock('@/lib/services/aguinaldo-payroll-service', () => ({
  previsualizarAguinaldo: mockPrevisualizarAguinaldo,
  executeAguinaldoRun: mockExecuteAguinaldoRun,
  recuperarAguinaldoRun: vi.fn(),
  registrarDispersionExcedente: vi.fn(),
  listarDispersionesExcedente: vi.fn(),
  AguinaldoRunDuplicadoError: class extends Error {},
  AguinaldoDispersionInvalidaError: class extends Error {},
}));

import { GET as getAguinaldo, POST as postAguinaldo } from '@/app/api/payroll/aguinaldo/route';
import { ApiError } from '@/lib/api/error';

describe('M10 AF-41 aguinaldo branch ownership enforcement', () => {
  const foreignBranchId = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePermissionApi.mockResolvedValue({
      ctx: { userId: 'admin-1', userCompanyId: 'tenant-1', userRole: 'ADMIN' },
    });
    mockAssertBranchOfCompany.mockRejectedValue(
      ApiError.forbidden('La sucursal no pertenece a tu empresa.')
    );
    mockPrevisualizarAguinaldo.mockResolvedValue({ employees: [] });
    mockExecuteAguinaldoRun.mockResolvedValue({ runId: 'run-1' });
  });

  it('rejects foreign branchId on GET /api/payroll/aguinaldo before previewing', async () => {
    const req = new NextRequest(
      `http://localhost/api/payroll/aguinaldo?anioFiscal=2026&branchId=${foreignBranchId}&fechaPago=2026-12-15`
    );
    const res = await getAguinaldo(req);
    expect(res.status).toBe(403);
    expect(mockAssertBranchOfCompany).toHaveBeenCalledWith('tenant-1', foreignBranchId);
    expect(mockPrevisualizarAguinaldo).not.toHaveBeenCalled();
  });

  it('rejects foreign branchId on POST /api/payroll/aguinaldo before stamping', async () => {
    const req = new NextRequest('http://localhost/api/payroll/aguinaldo', {
      method: 'POST',
      body: JSON.stringify({
        anioFiscal: 2026,
        branchId: foreignBranchId,
        fechaPago: '2026-12-15',
      }),
    });
    const res = await postAguinaldo(req);
    expect(res.status).toBe(403);
    expect(mockAssertBranchOfCompany).toHaveBeenCalledWith('tenant-1', foreignBranchId);
    expect(mockExecuteAguinaldoRun).not.toHaveBeenCalled();
  });
});
