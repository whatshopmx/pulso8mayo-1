import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const {
  mockRequirePermissionApi,
  mockWithCompanyContext,
  mockCalculateSeveranceForDate,
  mockDb,
} = vi.hoisted(() => ({
  mockRequirePermissionApi: vi.fn(),
  mockWithCompanyContext: vi.fn(),
  mockCalculateSeveranceForDate: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
  },
}));

vi.mock('@/lib/rbac/abac', () => ({
  requirePermissionApi: mockRequirePermissionApi,
}));

vi.mock('@/lib/db/tenant-context', () => ({
  withCompanyContext: mockWithCompanyContext,
}));

vi.mock('@/lib/services/ai-severance-calculator', () => ({
  AISeveranceCalculator: {
    calculateSeveranceForDate: mockCalculateSeveranceForDate,
  },
}));

vi.mock('@/lib/db', () => ({
  db: mockDb,
}));

import {
  authorizeSeveranceSimulation,
  linkAuthorizedSeveranceToTermination,
} from '@/lib/services/severance-simulation-service';
import { POST as postSeverance } from '@/app/api/labor/severance/route';
import { executeLaborReformRemindersJob } from '@/lib/inngest/functions/cron-labor-reform-reminders';

function makeSelectChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn().mockReturnValue(chain);
  chain.where = vi.fn().mockReturnValue(chain);
  chain.limit = vi.fn().mockResolvedValue(rows);
  return chain;
}

describe('G-REF-04..06 severance atomicity, route branch scope & reform reminder fault isolation', () => {
  const branch1 = '11111111-1111-4111-8111-111111111111';
  const branch2 = '22222222-2222-4222-8222-222222222222';
  const sim1 = '33333333-3333-4333-8333-333333333333';

  beforeEach(() => {
    vi.clearAllMocks();
    mockCalculateSeveranceForDate.mockReturnValue({
      constitutionalIndemnityMXN: 9000,
      seniorityPremiumMXN: 1000,
      aiReplacementPremiumMXN: 2000,
      minimumWageRule: { dailyCents: 31504, sourceUrl: 'https://conasami.gob.mx' },
      breakdown: {
        aiReplacementPremiumStatus: 'INITIATIVE',
        legalNote: 'LFT',
        registeredSalaryDeclared: true,
      },
    });
  });

  it('G-REF-04/05: runs authorizeSeveranceSimulation and linkAuthorizedSeveranceToTermination inside withCompanyContext transaction', async () => {
    const tx = {
      select: vi.fn().mockImplementation(() =>
        makeSelectChain([
          {
            id: sim1,
            companyId: 'tenant-1',
            userId: 'emp-1',
            status: 'SIMULATED',
            legalTotalCents: 1000000,
            authorizedAmountCents: 1000000,
            aiPremiumPolicyEnabled: false,
          },
        ])
      ),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: sim1, status: 'AUTHORIZED' }]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue(undefined),
      }),
    };
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(tx));

    const authorized = await authorizeSeveranceSimulation('tenant-1', 'rh-1', sim1);
    expect(authorized.status).toBe('AUTHORIZED');
    expect(mockWithCompanyContext).toHaveBeenCalledTimes(1);

    // Link termination also runs inside withCompanyContext
    const txLink = {
      select: vi.fn().mockImplementation(() =>
        makeSelectChain([
          {
            id: sim1,
            companyId: 'tenant-1',
            userId: 'emp-1',
            status: 'AUTHORIZED',
            legalTotalCents: 1000000,
            authorizedAmountCents: 1000000,
            aiPremiumPolicyEnabled: false,
          },
        ])
      ),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            returning: vi.fn().mockResolvedValue([{ id: sim1, status: 'LINKED_TO_TERMINATION' }]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockResolvedValue(undefined),
      }),
    };
    mockWithCompanyContext.mockImplementationOnce(async (_ctx, fn) => fn(txLink));

    const linked = await linkAuthorizedSeveranceToTermination('tenant-1', 'rh-1', 'emp-1', sim1);
    expect(linked.status).toBe('LINKED_TO_TERMINATION');
    expect(mockWithCompanyContext).toHaveBeenCalledTimes(2);
  });

  it('G-REF-04: blocks GERENTE cross-branch employee on POST /api/labor/severance', async () => {
    mockRequirePermissionApi.mockResolvedValueOnce({
      ctx: { userId: 'mgr-1', userCompanyId: 'tenant-1', userRole: 'GERENTE', userBranchId: branch1 },
    });
    mockDb.select.mockImplementationOnce(() =>
      makeSelectChain([{ id: 'emp-b2', companyId: 'tenant-1', branchId: branch2 }])
    );

    const res = await postSeverance(
      new NextRequest('http://localhost/api/labor/severance', {
        method: 'POST',
        body: JSON.stringify({
          userId: 'emp-b2',
          effectiveDate: '2026-12-24',
          wageZone: 'GENERAL',
          dailyIntegratedSalaryMXN: 500,
          tenureYears: 2,
          isAiReplacement: false,
        }),
      })
    );
    expect(res.status).toBe(403);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });

  it('G-REF-06: isolates per-event notification failure and supports explicit companyId scoping', async () => {
    const events = [
      {
        id: 'aaaaaaaa-1111-4111-8111-111111111111',
        companyId: 'tenant-1',
        userId: 'u-1',
        eventTitle: 'Evento 1',
        eventDate: '2026-12-20',
        selectionDeadline: '2026-12-26',
      },
      {
        id: 'bbbbbbbb-2222-4222-8222-222222222222',
        companyId: 'tenant-1',
        userId: 'u-2',
        eventTitle: 'Evento 2',
        eventDate: '2026-12-20',
        selectionDeadline: '2026-12-27',
      },
    ];

    const fakeClient = {
      select: vi
        .fn()
        .mockImplementationOnce(() => ({
          from: () => ({
            where: vi.fn().mockResolvedValue(events),
          }),
        }))
        .mockImplementation(() => makeSelectChain([])),
    };

    const sendNotification = vi
      .fn()
      .mockRejectedValueOnce(new Error('WhatsApp provider down'))
      .mockResolvedValueOnce(undefined);

    const result = await executeLaborReformRemindersJob({
      step: { run: async (_id, fn) => fn() },
      client: fakeClient as unknown as typeof import('@/lib/db').db,
      sendNotification,
      now: new Date('2026-12-24T09:00:00Z'),
      windowDays: 5,
      companyId: 'tenant-1',
    });

    expect(result.pendingSoonCount).toBe(2);
    expect(result.notifiedCount).toBe(1);
    expect(result.failedCount).toBe(1);
  });
});
