import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const { mockGetSession, mockDb, mockKpiService, mockAssertBranchOfCompany } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockDb: {
    select: vi.fn(),
    query: {
      kpiHistory: {
        findMany: vi.fn(),
      },
      kpiAlerts: {
        findFirst: vi.fn(),
      },
    },
  },
  mockKpiService: {
    getKpiById: vi.fn(),
    updateKpi: vi.fn(),
    deleteKpi: vi.fn(),
    getActiveAlerts: vi.fn(),
    acknowledgeAlert: vi.fn(),
    resolveAlert: vi.fn(),
    getKpis: vi.fn(),
    calculateKpiValue: vi.fn(),
  },
  mockAssertBranchOfCompany: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({
  getSession: mockGetSession,
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

vi.mock('@/lib/services/kpi-service', () => ({
  kpiService: mockKpiService,
}));

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

import { PUT as putKpi, DELETE as deleteKpi } from '@/app/api/kpi/[id]/route';
import { GET as getKpiAlerts } from '@/app/api/kpi/alerts/route';
import { POST as ackAlert, PUT as resolveAlert } from '@/app/api/kpi/alerts/[id]/route';
import { GET as getKpiDashboard } from '@/app/api/kpi/dashboard/route';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.innerJoin = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('AF-43 KPI RBAC, cross-tenant IDOR protection and branch scope', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockKpiService.getKpiById.mockResolvedValue(null);
    mockKpiService.updateKpi.mockResolvedValue({ id: 'kpi-other' });
    mockKpiService.deleteKpi.mockResolvedValue(undefined);
    mockKpiService.getActiveAlerts.mockResolvedValue([]);
    mockKpiService.acknowledgeAlert.mockResolvedValue({ id: 'alert-other' });
    mockKpiService.resolveAlert.mockResolvedValue({ id: 'alert-other' });
    mockKpiService.getKpis.mockResolvedValue([]);
    mockDb.query.kpiAlerts.findFirst.mockResolvedValue(null);
  });

  it('blocks EMPLEADO on PUT/DELETE /api/kpi/[id] and blocks cross-tenant PUT', async () => {
    mockGetSession.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });
    mockDb.select.mockImplementationOnce(() =>
      makeSelectChain([{ id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 }])
    );
    const empDel = await deleteKpi(new NextRequest('http://localhost/api/kpi/kpi-1', { method: 'DELETE' }), {
      params: Promise.resolve({ id: 'kpi-1' }),
    });
    expect(empDel.status).toBe(403);
    expect(mockKpiService.deleteKpi).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'admin-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null },
    });
    mockDb.select.mockImplementationOnce(() =>
      makeSelectChain([{ id: 'admin-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null }])
    );
    mockKpiService.getKpiById.mockResolvedValueOnce(null);
    const crossPut = await putKpi(
      new NextRequest('http://localhost/api/kpi/kpi-other-tenant', {
        method: 'PUT',
        body: JSON.stringify({ name: 'Hijacked' }),
      }),
      { params: Promise.resolve({ id: 'kpi-other-tenant' }) }
    );
    expect(crossPut.status).toBe(404);
    expect(mockKpiService.updateKpi).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO/READONLY on POST/PUT /api/kpi/alerts/[id] and rejects cross-tenant alert IDs', async () => {
    mockGetSession.mockResolvedValueOnce({
      user: { id: 'ro-1', role: 'READONLY', companyId: 'tenant-1', branchId: null },
    });
    const roAck = await ackAlert(
      new NextRequest('http://localhost/api/kpi/alerts/alert-1', { method: 'POST' }),
      { params: Promise.resolve({ id: 'alert-1' }) }
    );
    expect(roAck.status).toBe(403);
    expect(mockKpiService.acknowledgeAlert).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'admin-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null },
    });
    mockDb.select
      .mockImplementationOnce(() =>
        makeSelectChain([{ id: 'admin-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null }])
      )
      .mockImplementationOnce(() => makeSelectChain([]));
    const crossResolve = await resolveAlert(
      new NextRequest('http://localhost/api/kpi/alerts/alert-other-tenant', {
        method: 'PUT',
        body: JSON.stringify({ resolutionNotes: 'done' }),
      }),
      { params: Promise.resolve({ id: 'alert-other-tenant' }) }
    );
    expect(crossResolve.status).toBe(404);
    expect(mockKpiService.resolveAlert).not.toHaveBeenCalled();
  });

  it('blocks GERENTE from querying KPI alerts of another branch', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'mgr-1', role: 'GERENTE', companyId: 'tenant-1', branchId: branch1 },
    });
    mockDb.select.mockImplementation(() =>
      makeSelectChain([{ id: 'mgr-1', role: 'GERENTE', companyId: 'tenant-1', branchId: branch1 }])
    );

    const res = await getKpiAlerts(
      new NextRequest(`http://localhost/api/kpi/alerts?branchId=${branch2}`)
    );
    expect(res.status).toBe(403);
    expect(mockKpiService.getActiveAlerts).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO and cross-branch GERENTE on GET /api/kpi/dashboard', async () => {
    mockGetSession.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });
    const empRes = await getKpiDashboard(new NextRequest('http://localhost/api/kpi/dashboard'));
    expect(empRes.status).toBe(403);

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'mgr-1', role: 'GERENTE', companyId: 'tenant-1', branchId: branch1 },
    });
    const mgrRes = await getKpiDashboard(
      new NextRequest(`http://localhost/api/kpi/dashboard?branchId=${branch2}`)
    );
    expect(mgrRes.status).toBe(403);
    expect(mockKpiService.getKpis).not.toHaveBeenCalled();
  });
});
