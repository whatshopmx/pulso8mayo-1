import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const sendNotification = vi.fn().mockResolvedValue([]);
  const deliverChannel = vi.fn().mockResolvedValue({ channel: 'email', status: 'sent' });

  let instanceRow: Record<string, unknown> | null = {
    id: 'inst-1',
    workflowTemplateId: 'tpl-1',
    branchId: 'branch-1',
    data: {},
  };
  let templateRow: Record<string, unknown> | null = {
    id: 'tpl-1',
    companyId: 'comp-1',
    completionActions: [],
  };
  let stepsRows: Array<Record<string, unknown>> = [];
  let incidentsRows: Array<Record<string, unknown>> = [];
  let userRow: Record<string, unknown> | null = {
    id: 'user-1',
    name: 'Carlos',
    companyId: 'comp-1',
    branchId: 'branch-1',
    role: 'EMPLEADO',
  };
  let usersFindManyRows: Array<Record<string, unknown>> = [];

  const db = {
    query: {
      workflowInstances: {
        findFirst: vi.fn(async () => instanceRow),
      },
      workflowTemplates: {
        findFirst: vi.fn(async () => templateRow),
      },
      workflowInstanceSteps: {
        findMany: vi.fn(async () => stepsRows),
      },
      incidents: {
        findMany: vi.fn(async () => incidentsRows),
      },
      users: {
        findFirst: vi.fn(async () => userRow),
        findMany: vi.fn(async () => usersFindManyRows),
      },
      branches: {
        findFirst: vi.fn(async () => ({ id: 'branch-1', companyId: 'comp-1' })),
      },
    },
  };

  return {
    db,
    sendNotification,
    deliverChannel,
    setState: (next: {
      instance?: Record<string, unknown> | null;
      template?: Record<string, unknown> | null;
      steps?: Array<Record<string, unknown>>;
      incidents?: Array<Record<string, unknown>>;
      user?: Record<string, unknown> | null;
      users?: Array<Record<string, unknown>>;
    }) => {
      if ('instance' in next) instanceRow = next.instance ?? null;
      if ('template' in next) templateRow = next.template ?? null;
      if ('steps' in next) stepsRows = next.steps ?? [];
      if ('incidents' in next) incidentsRows = next.incidents ?? [];
      if ('user' in next) userRow = next.user ?? null;
      if ('users' in next) usersFindManyRows = next.users ?? [];
    },
  };
});

vi.mock('@/lib/db', () => ({ db: mocks.db }));
vi.mock('@/lib/services/notification-dispatcher', () => ({
  NotificationDispatcher: {
    sendNotification: mocks.sendNotification,
    deliverChannel: mocks.deliverChannel,
  },
}));

import {
  WorkflowActionRunner,
  evaluateCompletionActionCondition,
} from '@/lib/services/workflow-action-runner';

describe('WorkflowActionRunner — SEND_NOTIFICATION y condiciones (Task 11)', () => {
  beforeEach(() => {
    mocks.setState({
      instance: {
        id: 'inst-1',
        workflowTemplateId: 'tpl-1',
        branchId: 'branch-1',
        data: {},
      },
      template: {
        id: 'tpl-1',
        companyId: 'comp-1',
        completionActions: [],
      },
      steps: [],
      incidents: [],
      user: {
        id: 'user-1',
        name: 'Carlos',
        companyId: 'comp-1',
        branchId: 'branch-1',
        role: 'EMPLEADO',
      },
      users: [],
    });
    vi.clearAllMocks();
  });

  it('evaluateCompletionActionCondition evalúa always, issues_found, severity=CRITICAL y rejected', () => {
    expect(
      evaluateCompletionActionCondition('always', { incidents: [], steps: [] })
    ).toBe(true);

    expect(
      evaluateCompletionActionCondition('issues_found', {
        incidents: [{ severity: 'WARNING', status: 'RESOLVED' }],
        steps: [],
      })
    ).toBe(false);

    expect(
      evaluateCompletionActionCondition('issues_found', {
        incidents: [{ severity: 'WARNING', status: 'DETECTED' }],
        steps: [],
      })
    ).toBe(true);

    expect(
      evaluateCompletionActionCondition('severity=CRITICAL', {
        incidents: [{ severity: 'WARNING', status: 'DETECTED' }],
        steps: [],
      })
    ).toBe(false);

    expect(
      evaluateCompletionActionCondition('severity=CRITICAL', {
        incidents: [{ severity: 'CRITICAL', status: 'DETECTED' }],
        steps: [],
      })
    ).toBe(true);

    expect(
      evaluateCompletionActionCondition('rejected', {
        incidents: [],
        steps: [{ stepId: 'paso-8', value: '"Rechazar"' }],
      })
    ).toBe(true);
  });

  it('handleSendNotification acepta target como string[] y como string, incluye OWNER corporativo (branchId null) y respeta channel', async () => {
    mocks.setState({
      template: {
        id: 'tpl-1',
        companyId: 'comp-1',
        completionActions: [
          {
            type: 'SEND_NOTIFICATION',
            target: ['GERENTE', 'OWNER'],
            channel: 'email',
            message: 'Checklist finalizado correctamente',
          },
          {
            type: 'SEND_NOTIFICATION',
            target: 'GERENTE, OWNER',
            channel: 'in-app',
            message: 'Resumen in-app',
          },
        ],
      },
      users: [
        {
          id: 'u-gerente',
          name: 'Ana Gerente',
          email: 'ana@empresa.mx',
          role: 'GERENTE',
          companyId: 'comp-1',
          branchId: 'branch-1',
        },
        {
          id: 'u-owner',
          name: 'Luis Dueño',
          email: 'luis@empresa.mx',
          role: 'OWNER',
          companyId: 'comp-1',
          branchId: null,
        },
      ],
    });

    await WorkflowActionRunner.runCompletionActions('inst-1', 'user-1');

    expect(mocks.deliverChannel).toHaveBeenCalledTimes(4);
    expect(mocks.deliverChannel.mock.calls[0][0]).toBe('email');
    expect(mocks.deliverChannel.mock.calls[1][0]).toBe('email');
    expect(mocks.deliverChannel.mock.calls[1][3]).toMatchObject({ id: 'u-owner', branchId: null });
    expect(mocks.deliverChannel.mock.calls[2][0]).toBe('in-app');
    expect(mocks.deliverChannel.mock.calls[3][0]).toBe('in-app');
  });

  it('omite acciones cuya condition no se cumple (issues_found / severity=CRITICAL)', async () => {
    mocks.setState({
      template: {
        id: 'tpl-1',
        companyId: 'comp-1',
        completionActions: [
          {
            type: 'SEND_NOTIFICATION',
            target: ['OWNER'],
            channel: 'email',
            condition: 'issues_found',
            message: 'Solo si hay hallazgos',
          },
          {
            type: 'SEND_NOTIFICATION',
            target: ['OWNER'],
            channel: 'email',
            condition: 'severity=CRITICAL',
            message: 'Solo si es crítico',
          },
        ],
      },
      incidents: [],
      users: [
        {
          id: 'u-owner',
          name: 'Luis',
          email: 'luis@empresa.mx',
          role: 'OWNER',
          companyId: 'comp-1',
          branchId: null,
        },
      ],
    });

    await WorkflowActionRunner.runCompletionActions('inst-1', 'user-1');
    expect(mocks.deliverChannel).not.toHaveBeenCalled();
  });
});
