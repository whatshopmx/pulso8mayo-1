import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockGetSession,
  mockRequireAuth,
  mockRequireTenant,
  mockAuthContext,
  mockAssertBranchOfCompany,
  mockSalesSummary,
  mockChannelBreakdown,
  mockDailySalesTrend,
  mockAnswerQuestion,
  mockGenerateExternalToken,
  mockSendNotification,
  mockDb,
} = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockRequireAuth: vi.fn(),
  mockRequireTenant: vi.fn(),
  mockAuthContext: vi.fn(),
  mockAssertBranchOfCompany: vi.fn(),
  mockSalesSummary: vi.fn(),
  mockChannelBreakdown: vi.fn(),
  mockDailySalesTrend: vi.fn(),
  mockAnswerQuestion: vi.fn(),
  mockGenerateExternalToken: vi.fn(),
  mockSendNotification: vi.fn(),
  mockDb: {
    query: {
      users: {
        findFirst: vi.fn(),
      },
    },
  },
}));

vi.mock('next/headers', () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

vi.mock('@/lib/auth', () => ({
  getSession: mockGetSession,
  auth: {
    api: {
      getSession: mockGetSession,
    },
  },
}));

vi.mock('@/lib/tenant-context', () => ({
  requireAuth: mockRequireAuth,
  requireTenant: mockRequireTenant,
}));

vi.mock('@/lib/api/with-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api/with-auth')>('@/lib/api/with-auth');
  return {
    ...actual,
    withRoleAuth: (
      _roles: string[],
      handler: (req: NextRequest, ctx: { auth: unknown }) => Promise<Response>
    ) => {
      return async (req: NextRequest) => {
        const auth = await mockAuthContext();
        return handler(req, { auth });
      };
    },
  };
});

vi.mock('@/lib/branch-scope', async () => {
  const actual = await vi.importActual<typeof import('@/lib/branch-scope')>('@/lib/branch-scope');
  return {
    ...actual,
    assertBranchOfCompany: mockAssertBranchOfCompany,
  };
});

vi.mock('@/lib/services/sales-analytics-service', () => ({
  getSalesSummary: mockSalesSummary,
  getChannelBreakdown: mockChannelBreakdown,
  getDailySalesTrend: mockDailySalesTrend,
}));

vi.mock('@/lib/services/intelligence-service', () => ({
  IntelligenceService: {
    answerQuestion: mockAnswerQuestion,
  },
}));

vi.mock('@/lib/services/external-report-service', () => ({
  ExternalReportService: {
    generateExternalToken: mockGenerateExternalToken,
  },
}));

vi.mock('@/lib/services/notification-dispatcher', () => ({
  NotificationDispatcher: {
    sendNotification: mockSendNotification,
  },
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import { GET as getSalesAnalytics } from '@/app/api/sales/analytics/route';
import { POST as postInventoryInsights } from '@/app/api/ai/inventory-insights/route';
import { POST as postExternalReport } from '@/app/api/external-reports/generate/route';
import { POST as postTestWhatsapp } from '@/app/api/notifications/test-whatsapp/route';
import { ApiError } from '@/lib/api/error';

describe('AF-42 cross-domain RBAC and branch scope enforcement', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertBranchOfCompany.mockResolvedValue(undefined);
    mockSalesSummary.mockResolvedValue({ totalSales: 1000 });
    mockChannelBreakdown.mockResolvedValue([]);
    mockDailySalesTrend.mockResolvedValue([]);
    mockAnswerQuestion.mockResolvedValue({ answer: 'ok', data: {}, sources: [] });
    mockGenerateExternalToken.mockResolvedValue({ token: 'jwt-1' });
    mockSendNotification.mockResolvedValue(undefined);
    mockDb.query.users.findFirst.mockResolvedValue({
      id: 'emp-2',
      name: 'Otro Empleado',
      companyId: 'tenant-1',
      branchId: branch2,
    });
  });

  it('enforces branch scope on GET /api/sales/analytics so GERENTE cannot query another branch', async () => {
    mockAuthContext.mockResolvedValue({
      tenantId: 'tenant-1',
      branchId: branch1,
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });

    const req = new NextRequest(`http://localhost/api/sales/analytics?branchId=${branch2}`);
    const res = await getSalesAnalytics(req);

    expect(res.status).toBe(403);
    expect(mockSalesSummary).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO and foreign branchId on POST /api/ai/inventory-insights', async () => {
    mockGetSession.mockResolvedValueOnce({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });
    const empRes = await postInventoryInsights(
      new NextRequest('http://localhost/api/ai/inventory-insights', {
        method: 'POST',
        body: JSON.stringify({ question: 'Cual es el costo total?' }),
      })
    );
    expect(empRes.status).toBe(403);
    expect(mockAnswerQuestion).not.toHaveBeenCalled();

    mockGetSession.mockResolvedValueOnce({
      user: { id: 'admin-1', role: 'ADMIN', companyId: 'tenant-1', branchId: null },
    });
    mockAssertBranchOfCompany.mockRejectedValueOnce(
      ApiError.forbidden('La sucursal no pertenece a tu empresa.')
    );
    const foreignRes = await postInventoryInsights(
      new NextRequest('http://localhost/api/ai/inventory-insights', {
        method: 'POST',
        body: JSON.stringify({ question: 'Cual es el costo total?', branchId: branch2 }),
      })
    );
    expect(foreignRes.status).toBe(403);
    expect(mockAnswerQuestion).not.toHaveBeenCalled();
  });

  it('blocks GERENTE from generating external report token for another branch', async () => {
    mockRequireAuth.mockResolvedValue({
      user: { id: 'mgr-1', role: 'GERENTE', branchId: branch1 },
    });
    mockRequireTenant.mockResolvedValue({ id: 'tenant-1', branchId: branch1 });

    const req = new NextRequest('http://localhost/api/external-reports/generate', {
      method: 'POST',
      body: JSON.stringify({
        reportType: 'NOM-251',
        branchId: branch2,
        startDate: '2026-12-01',
        endDate: '2026-12-15',
        recipientName: 'Auditor',
        recipientRole: 'Inspector',
      }),
    });
    const res = await postExternalReport(req);

    expect(res.status).toBe(403);
    expect(mockGenerateExternalToken).not.toHaveBeenCalled();
  });

  it('blocks EMPLEADO from triggering test WhatsApp notifications to coworkers', async () => {
    mockGetSession.mockResolvedValue({
      user: { id: 'emp-1', role: 'EMPLEADO', companyId: 'tenant-1', branchId: branch1 },
    });

    const req = new NextRequest('http://localhost/api/notifications/test-whatsapp', {
      method: 'POST',
      body: JSON.stringify({
        type: 'incident',
        userId: 'emp-2',
        incidentTitle: 'Spam test',
      }),
    });
    const res = await postTestWhatsapp(req);

    expect(res.status).toBe(403);
    expect(mockSendNotification).not.toHaveBeenCalled();
  });
});
