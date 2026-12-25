import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequirePermissionApi,
  mockAssertBranchOfCompany,
  mockListElectronicRegistry,
  mockUpsertElectronicRegistry,
  mockListLeySilla,
  mockEvaluateLeySilla,
  mockListOffHours,
  mockCreateOffHours,
  mockGetMentalHealthBalance,
  mockSubmitMentalHealth,
  mockDb,
} = vi.hoisted(() => ({
  mockRequirePermissionApi: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockListElectronicRegistry: vi.fn(),
  mockUpsertElectronicRegistry: vi.fn(),
  mockListLeySilla: vi.fn(),
  mockEvaluateLeySilla: vi.fn(),
  mockListOffHours: vi.fn(),
  mockCreateOffHours: vi.fn(),
  mockGetMentalHealthBalance: vi.fn(),
  mockSubmitMentalHealth: vi.fn(),
  mockDb: {
    select: vi.fn(),
  },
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

vi.mock('@/lib/services/compliance/electronic-registry-readiness-service', () => ({
  ELECTRONIC_REGISTRY_STATUSES: ['OFF', 'WIRING', 'READY'] as const,
  listElectronicRegistryReadiness: mockListElectronicRegistry,
  upsertElectronicRegistryReadiness: mockUpsertElectronicRegistry,
}));

vi.mock('@/lib/services/compliance/ley-silla-persistence-service', () => ({
  listLeySillaAssessments: mockListLeySilla,
  evaluateAndSaveLeySilla: mockEvaluateLeySilla,
}));

vi.mock('@/lib/services/off-hours-event-persistence-service', () => ({
  listOffHoursEvents: mockListOffHours,
  createOffHoursEvent: mockCreateOffHours,
  selectOffHoursCompensatoryRest: vi.fn(),
}));

vi.mock('@/lib/services/mental-health-leave-integration-service', () => ({
  getMentalHealthLeaveBalance: mockGetMentalHealthBalance,
  submitMentalHealthLeaveRequest: mockSubmitMentalHealth,
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import { GET as getElectronicRegistry, PUT as putElectronicRegistry } from '@/app/api/compliance/electronic-registry/route';
import { GET as getLeySilla, POST as postLeySilla } from '@/app/api/compliance/ley-silla/route';
import { GET as getOffHours, POST as postOffHours } from '@/app/api/labor/off-hours-events/route';
import { GET as getMentalHealth, POST as postMentalHealth } from '@/app/api/labor/mental-health-leave/route';
import { ApiError } from '@/lib/api/error';

function makeUserSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('G-LEG-02 & G-REF-01..03 branch scope, tenant ownership & privacy', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockListElectronicRegistry.mockResolvedValue({ items: [], legalMeta: null });
    mockUpsertElectronicRegistry.mockResolvedValue({ id: 'er-1' });
    mockListLeySilla.mockResolvedValue({ assessments: [], summary: { totalEvaluated: 0, compliantCount: 0, nonCompliantCount: 0 } });
    mockEvaluateLeySilla.mockResolvedValue({ id: 'ls-1' });
    mockListOffHours.mockResolvedValue([]);
    mockCreateOffHours.mockResolvedValue({ id: 'oh-1' });
    mockGetMentalHealthBalance.mockResolvedValue({ remainingDays: 3 });
    mockSubmitMentalHealth.mockResolvedValue({ id: 'mh-1' });
    mockDb.select.mockImplementation(() => makeUserSelectChain([]));
  });

  it('G-LEG-02: blocks GERENTE cross-branch GET and foreign branchId PUT on /api/compliance/electronic-registry', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    const crossRes = await getElectronicRegistry(
      new NextRequest(`http://localhost/api/compliance/electronic-registry?branchId=${branch2}`)
    );
    expect(crossRes.status).toBe(403);
    expect(mockListElectronicRegistry).not.toHaveBeenCalled();

    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'admin-1', userCompanyId: 'tenant-1', userRole: 'ADMIN', userBranchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await putElectronicRegistry(
      new NextRequest('http://localhost/api/compliance/electronic-registry', {
        method: 'PUT',
        body: JSON.stringify({ branchId: branch2, status: 'WIRING' }),
      })
    );
    expect(foreignRes.status).toBe(400);
    expect(mockUpsertElectronicRegistry).not.toHaveBeenCalled();
  });

  it('G-REF-01: blocks GERENTE cross-branch GET and foreign branchId POST on /api/compliance/ley-silla', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    const crossRes = await getLeySilla(
      new NextRequest(`http://localhost/api/compliance/ley-silla?branchId=${branch2}`)
    );
    expect(crossRes.status).toBe(403);
    expect(mockListLeySilla).not.toHaveBeenCalled();

    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'admin-1', userCompanyId: 'tenant-1', userRole: 'ADMIN', userBranchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await postLeySilla(
      new NextRequest('http://localhost/api/compliance/ley-silla', {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch2,
          jobRole: 'Cajero',
          standingRiskType: 'ESTATICA',
          hoursStandingPerShift: 8,
          hasBackrestChair: true,
          seatLocation: 'WORKSTATION',
          ritPausesConfigured: true,
          pauseIntervalMinutes: 120,
        }),
      })
    );
    expect(foreignRes.status).toBe(400);
    expect(mockEvaluateLeySilla).not.toHaveBeenCalled();
  });

  it('G-REF-02: blocks GERENTE cross-branch GET and foreign branchId POST on /api/labor/off-hours-events', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    const crossRes = await getOffHours(
      new NextRequest(`http://localhost/api/labor/off-hours-events?branchId=${branch2}`)
    );
    expect(crossRes.status).toBe(403);
    expect(mockListOffHours).not.toHaveBeenCalled();

    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'admin-1', userCompanyId: 'tenant-1', userRole: 'ADMIN', userBranchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(ApiError.badRequest('Sucursal inválida'));
    const foreignRes = await postOffHours(
      new NextRequest('http://localhost/api/labor/off-hours-events', {
        method: 'POST',
        body: JSON.stringify({
          branchId: branch2,
          userId: 'emp-1',
          eventTitle: 'Inventario nocturno',
          eventDate: '2026-12-28',
          hoursSpent: 4,
          isRestDayEvent: false,
          justificationByEmployer: 'Cierre de año',
        }),
      })
    );
    expect(foreignRes.status).toBe(400);
    expect(mockCreateOffHours).not.toHaveBeenCalled();
  });

  it('G-REF-03: blocks READONLY from reading/creating other user mental-health leave and GERENTE cross-branch', async () => {
    // READONLY reading another user's private mental health balance -> 403
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'ro-1', userCompanyId: 'tenant-1', userRole: 'READONLY', userBranchId: null },
    });
    const roReadRes = await getMentalHealth(
      new NextRequest('http://localhost/api/labor/mental-health-leave?userId=emp-other')
    );
    expect(roReadRes.status).toBe(403);
    expect(mockGetMentalHealthBalance).not.toHaveBeenCalled();

    // READONLY creating mental health leave -> 403
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'ro-1', userCompanyId: 'tenant-1', userRole: 'READONLY', userBranchId: null },
    });
    const roPostRes = await postMentalHealth(
      new NextRequest('http://localhost/api/labor/mental-health-leave', {
        method: 'POST',
        body: JSON.stringify({ userId: 'emp-other', startDate: '2026-12-28', daysRequested: 2 }),
      })
    );
    expect(roPostRes.status).toBe(403);
    expect(mockSubmitMentalHealth).not.toHaveBeenCalled();

    // GERENTE from branch1 reading employee from branch2 -> 403
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    mockDb.select.mockImplementationOnce(() =>
      makeUserSelectChain([{ id: 'emp-b2', companyId: 'tenant-1', branchId: branch2 }])
    );
    const crossMgrRes = await getMentalHealth(
      new NextRequest('http://localhost/api/labor/mental-health-leave?userId=emp-b2')
    );
    expect(crossMgrRes.status).toBe(403);
    expect(mockGetMentalHealthBalance).not.toHaveBeenCalled();
  });
});
