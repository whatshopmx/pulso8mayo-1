import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const selectResultQueue: unknown[][] = [];
  const deliverChannel = vi.fn().mockResolvedValue({ channel: 'whatsapp', status: 'sent' });
  const inngestSend = vi.fn().mockResolvedValue(undefined);
  let incidentFindFirstResult: { status: string } | null = { status: 'DETECTED' };
  const capturedFunctions = new Map<string, { config: Record<string, unknown>; handler: (...args: unknown[]) => Promise<unknown> }>();

  const db = {
    select: vi.fn(() => {
      const result = selectResultQueue.shift() ?? [];
      const chain = {
        from: vi.fn(() => chain),
        where: vi.fn(() => chain),
        limit: vi.fn(async () => result),
        then: (resolve: (value: unknown) => void, reject?: (err: unknown) => void) =>
          Promise.resolve(result).then(resolve, reject),
      };
      return chain;
    }),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(async () => []),
      })),
    })),
    query: {
      incidents: {
        findFirst: vi.fn(async () => incidentFindFirstResult),
      },
    },
  };

  return {
    db,
    selectResultQueue,
    deliverChannel,
    inngestSend,
    capturedFunctions,
    setIncidentStatus: (val: { status: string } | null) => {
      incidentFindFirstResult = val;
    },
  };
});

vi.mock('@/lib/db', () => ({ db: mocks.db }));
vi.mock('@/lib/services/notification-dispatcher', () => ({
  NotificationDispatcher: {
    deliverChannel: mocks.deliverChannel,
  },
}));
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: mocks.inngestSend,
    createFunction: vi.fn((config: Record<string, unknown>, handler: (...args: unknown[]) => Promise<unknown>) => {
      if (typeof config.id === 'string') {
        mocks.capturedFunctions.set(config.id, { config, handler });
      }
      return { config, handler };
    }),
  },
}));

import {
  EscalationService,
  computeIncrementalEscalationDelays,
} from '@/lib/services/escalation-service';
import '@/lib/inngest/functions/incident-escalation';
import { IncidentEngine } from '@/lib/services/incident-engine';

describe('EscalationService e incidentEscalationChainFn (Task 10)', () => {
  beforeEach(() => {
    mocks.selectResultQueue.length = 0;
    mocks.setIncidentStatus({ status: 'DETECTED' });
    vi.clearAllMocks();
  });

  it('calcula deltas incrementales (15m y 30m -> 15m + 15m = 30m total, no 45m)', () => {
    const schedule = computeIncrementalEscalationDelays([
      { level: 2, afterMinutes: 30, triggerAfterMinutes: 30 },
      { level: 1, afterMinutes: 15, triggerAfterMinutes: 15 },
      { level: 3, afterMinutes: 60, triggerAfterMinutes: 60 },
    ]);

    expect(schedule.map((s) => ({ level: s.level.level, delta: s.deltaMinutes }))).toEqual([
      { level: 1, delta: 15 },
      { level: 2, delta: 15 },
      { level: 3, delta: 30 },
    ]);
  });

  it('incidentEscalationChainFn declara cancelOn incident/resolved y retorna limpiamente sin throw si ya está RESOLVED', async () => {
    const fn = mocks.capturedFunctions.get('incident-escalation-chain');
    expect(fn).toBeDefined();
    expect(fn?.config.cancelOn).toEqual([
      { event: 'incident/resolved', match: 'data.incidentId' },
    ]);

    mocks.setIncidentStatus({ status: 'RESOLVED' });
    const sleepCalls: Array<{ name: string; duration: string }> = [];
    const step = {
      sleep: vi.fn(async (name: string, duration: string) => {
        sleepCalls.push({ name, duration });
      }),
      run: vi.fn(async (_name: string, work: () => Promise<unknown>) => await work()),
    };

    const result = await fn!.handler({
      event: {
        data: {
          incidentId: 'inc-1',
          chain: [
            { level: 1, triggerAfterMinutes: 15, notifyRoles: ['GERENTE'], channel: 'whatsapp' },
            { level: 2, triggerAfterMinutes: 30, notifyRoles: ['OWNER'], channel: 'email' },
          ],
        },
      },
      step,
    });

    expect(sleepCalls).toEqual([{ name: 'level-1-delay', duration: '15m' }]);
    expect(result).toEqual({ stopped: true, reason: 'already_resolved' });
  });

  it('IncidentEngine.afterResolution emite incident/resolved a Inngest', async () => {
    mocks.selectResultQueue.push([], [{ status: 'IN_PROGRESS' }]);
    await IncidentEngine.afterResolution('inc-99', 'inst-99');

    expect(mocks.inngestSend).toHaveBeenCalledWith({
      name: 'incident/resolved',
      data: { incidentId: 'inc-99', instanceId: 'inst-99' },
    });
  });

  it('evaluateTriggerCondition soporta immediate, remediation_failed, no_response y no_technician_response', () => {
    expect(
      EscalationService.evaluateTriggerCondition('immediate', {
        id: 'inc-1',
        title: 'Alerta',
        status: 'DETECTED',
      })
    ).toBe(true);

    expect(
      EscalationService.evaluateTriggerCondition('immediate', {
        id: 'inc-1',
        title: 'Alerta',
        status: 'RESOLVED',
      })
    ).toBe(false);

    expect(
      EscalationService.evaluateTriggerCondition('remediation_failed', {
        id: 'inc-1',
        title: 'Alerta',
        status: 'IN_REMEDIATION',
        metadata: { remediationTimedOut: true },
      })
    ).toBe(true);

    expect(
      EscalationService.evaluateTriggerCondition('no_response', {
        id: 'inc-1',
        title: 'Alerta',
        status: 'DETECTED',
        metadata: { acknowledgedAt: '2026-12-21T10:00:00Z' },
      })
    ).toBe(false);

    expect(
      EscalationService.evaluateTriggerCondition('no_technician_response', {
        id: 'inc-1',
        title: 'Alerta',
        status: 'AWAITING_EXTERNAL',
        metadata: {},
      })
    ).toBe(true);

    expect(
      EscalationService.evaluateTriggerCondition('no_technician_response', {
        id: 'inc-1',
        title: 'Alerta',
        status: 'AWAITING_EXTERNAL',
        metadata: { externalServiceConfirmedAt: '2026-12-21T10:00:00Z' },
      })
    ).toBe(false);
  });

  it('notifyRoles entrega notificaciones por whatsapp, email e in-app vía NotificationDispatcher', async () => {
    const user = {
      id: 'user-1',
      name: 'Ana Gerente',
      email: 'ana@empresa.mx',
      phone: '+525512345678',
      whatsappPhone: '+525512345678',
      role: 'GERENTE',
      companyId: 'comp-1',
      branchId: 'branch-1',
    };

    for (const channel of ['whatsapp', 'email', 'in-app'] as const) {
      mocks.selectResultQueue.push([{ companyId: 'comp-1' }], [user]);
      await EscalationService.notifyRoles('branch-1', ['GERENTE'], 'Alerta de prueba', channel);
    }

    expect(mocks.deliverChannel).toHaveBeenCalledTimes(3);
    expect(mocks.deliverChannel.mock.calls[0][0]).toBe('whatsapp');
    expect(mocks.deliverChannel.mock.calls[1][0]).toBe('email');
    expect(mocks.deliverChannel.mock.calls[2][0]).toBe('in-app');
  });
});
