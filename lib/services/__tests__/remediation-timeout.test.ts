import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const selectResultQueue: unknown[][] = [];
  const updatedPayloads: Record<string, unknown>[] = [];
  const inngestSend = vi.fn().mockResolvedValue(undefined);
  const executeEscalationLevel = vi.fn().mockResolvedValue(undefined);

  const db = {
    select: vi.fn(() => {
      const result = selectResultQueue.shift() ?? [];
      const chain = {
        from: vi.fn(() => chain),
        where: vi.fn(() => chain),
        limit: vi.fn(async () => result),
      };
      return chain;
    }),
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => ({
        where: vi.fn(async () => {
          updatedPayloads.push(values);
          return [];
        }),
      })),
    })),
  };

  return {
    db,
    selectResultQueue,
    updatedPayloads,
    inngestSend,
    executeEscalationLevel,
  };
});

vi.mock('@/lib/db', () => ({ db: mocks.db }));
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: mocks.inngestSend,
    createFunction: vi.fn((config: unknown, handler: unknown) => ({ config, handler })),
  },
}));
vi.mock('@/lib/services/escalation-service', () => ({
  EscalationService: {
    executeEscalationLevel: mocks.executeEscalationLevel,
    notifyRoles: vi.fn().mockResolvedValue(undefined),
    cancelEscalation: vi.fn().mockResolvedValue(undefined),
  },
}));

import { RemediationService } from '@/lib/services/remediation-service';

describe('Remediation timeout enforcement (Task 9)', () => {
  beforeEach(() => {
    mocks.selectResultQueue.length = 0;
    mocks.updatedPayloads.length = 0;
    vi.clearAllMocks();
  });

  it('startRemediationProtocol emite incident/remediation.started cuando timeoutMinutes > 0', async () => {
    await RemediationService.startRemediationProtocol({
      id: 'inc-timeout-1',
      branchId: 'branch-1',
      metadata: {},
      remediationProtocol: {
        enabled: true,
        maxAttempts: 2,
        timeoutMinutes: 15,
        steps: [{ instruction: 'Ajustar termostato', waitSeconds: 60 }],
      },
    });

    expect(mocks.inngestSend).toHaveBeenCalledWith({
      name: 'incident/remediation.started',
      data: {
        incidentId: 'inc-timeout-1',
        timeoutMinutes: 15,
      },
    });
  });

  it('startRemediationProtocol no agenda sleeps cuando timeoutMinutes <= 0 o no está definido', async () => {
    await RemediationService.startRemediationProtocol({
      id: 'inc-no-timeout-1',
      branchId: 'branch-1',
      metadata: {},
      remediationProtocol: {
        enabled: true,
        maxAttempts: 2,
        timeoutMinutes: 0,
        steps: [{ instruction: 'Limpiar superficie', waitSeconds: 0 }],
      },
    });

    await RemediationService.startRemediationProtocol({
      id: 'inc-no-timeout-2',
      branchId: 'branch-1',
      metadata: {},
      remediationProtocol: {
        enabled: true,
        maxAttempts: 2,
        steps: [{ instruction: 'Limpiar superficie', waitSeconds: 0 }],
      },
    });

    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });

  it('handleRemediationTimeout sale sin escalar si el incidente ya fue RESOLVED', async () => {
    mocks.selectResultQueue.push([
      {
        id: 'inc-resolved',
        status: 'RESOLVED',
        metadata: {},
        escalationChain: [],
      },
    ]);

    const result = await RemediationService.handleRemediationTimeout('inc-resolved');

    expect(result).toEqual({
      timedOut: false,
      skipped: true,
      reason: 'status_RESOLVED',
    });
    expect(mocks.updatedPayloads).toHaveLength(0);
    expect(mocks.executeEscalationLevel).not.toHaveBeenCalled();
    expect(mocks.inngestSend).not.toHaveBeenCalled();
  });

  it('handleRemediationTimeout escala a ESCALATED y dispara el nivel remediation_failed / no_response de escalationChain', async () => {
    mocks.selectResultQueue.push([
      {
        id: 'inc-expired',
        status: 'IN_REMEDIATION',
        metadata: { remediationAttempts: 1 },
        escalationChain: [
          {
            level: 1,
            triggerAfterMinutes: 10,
            triggerCondition: 'immediate',
            notifyRoles: ['SUPERVISOR'],
            channel: 'whatsapp',
            message: 'Aviso inicial',
          },
          {
            level: 2,
            triggerAfterMinutes: 20,
            triggerCondition: 'remediation_failed',
            notifyRoles: ['GERENTE', 'OWNER'],
            channel: 'email',
            message: 'Remediación vencida',
          },
        ],
      },
    ]);

    const result = await RemediationService.handleRemediationTimeout('inc-expired');

    expect(result).toEqual({
      timedOut: true,
      skipped: false,
      via: 'escalation_chain',
      level: 2,
    });
    expect(mocks.updatedPayloads).toHaveLength(1);
    expect(mocks.updatedPayloads[0]).toMatchObject({
      status: 'ESCALATED',
      metadata: expect.objectContaining({
        remediationTimedOut: true,
        remediationFailed: true,
      }),
    });
    expect(mocks.executeEscalationLevel).toHaveBeenCalledWith(
      'inc-expired',
      expect.objectContaining({
        level: 2,
        triggerCondition: 'remediation_failed',
        notifyRoles: ['GERENTE', 'OWNER'],
      })
    );
  });

  it('handleRemediationTimeout envía incident/detected si el incidente no tiene escalationChain', async () => {
    mocks.selectResultQueue.push([
      {
        id: 'inc-no-chain',
        status: 'IN_REMEDIATION',
        metadata: {},
        escalationChain: null,
      },
    ]);

    const result = await RemediationService.handleRemediationTimeout('inc-no-chain');

    expect(result).toEqual({
      timedOut: true,
      skipped: false,
      via: 'incident_detected',
    });
    expect(mocks.inngestSend).toHaveBeenCalledWith({
      name: 'incident/detected',
      data: { incidentId: 'inc-no-chain' },
    });
  });
});
