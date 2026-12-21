import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const sendNotification = vi.fn().mockResolvedValue([]);
  const deliverChannel = vi.fn().mockResolvedValue({ channel: 'email', status: 'sent' });
  const inngestSend = vi.fn().mockResolvedValue(undefined);
  const createExecution = vi.fn().mockResolvedValue({ id: 'next-inst-1' });
  const logEmployeeAction = vi.fn().mockResolvedValue(undefined);
  const insertedRecords: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const updatedRecords: Array<{ table: unknown; values: Record<string, unknown> }> = [];

  let instanceRow: Record<string, unknown> | null = {
    id: 'inst-1',
    workflowTemplateId: 'tpl-1',
    branchId: 'branch-1',
    assigneeId: 'user-1',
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
    insert: vi.fn((table: unknown) => ({
      values: vi.fn(async (values: Record<string, unknown>) => {
        insertedRecords.push({ table, values });
        return [values];
      }),
    })),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((values: Record<string, unknown>) => ({
        where: vi.fn(async () => {
          updatedRecords.push({ table, values });
          return [];
        }),
      })),
    })),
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
    insertedRecords,
    updatedRecords,
    sendNotification,
    deliverChannel,
    inngestSend,
    createExecution,
    logEmployeeAction,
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
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: mocks.inngestSend,
  },
}));
vi.mock('@/lib/services/workflow-execution-service', () => ({
  WorkflowExecutionService: {
    createExecution: mocks.createExecution,
  },
}));
vi.mock('@/lib/services/audit-service', () => ({
  AuditService: {
    logEmployeeAction: mocks.logEmployeeAction,
  },
}));

import {
  WorkflowActionRunner,
  evaluateCompletionActionCondition,
  findStepByRoleOrId,
} from '@/lib/services/workflow-action-runner';
import { equipmentAlerts, incidents, workflowInstances } from '@/lib/db/schema';

describe('WorkflowActionRunner — SEND_NOTIFICATION, condiciones y handlers prioritarios (Tasks 11 y 12)', () => {
  beforeEach(() => {
    mocks.insertedRecords.length = 0;
    mocks.updatedRecords.length = 0;
    mocks.setState({
      instance: {
        id: 'inst-1',
        workflowTemplateId: 'tpl-1',
        branchId: 'branch-1',
        assigneeId: 'user-1',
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
    expect(mocks.deliverChannel.mock.calls[1][3]).toMatchObject({ id: 'u-owner', branchId: null });
    expect(mocks.deliverChannel.mock.calls[2][0]).toBe('in-app');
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
    });

    await WorkflowActionRunner.runCompletionActions('inst-1', 'user-1');
    expect(mocks.deliverChannel).not.toHaveBeenCalled();
  });

  it('TRIGGER_NEXT_WORKFLOW soporta ejecución inmediata, diferida vía Inngest y rechaza bucles infinitos', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    mocks.setState({
      template: {
        id: 'tpl-1',
        companyId: 'comp-1',
        completionActions: [
          // Auto-disparo: debe rechazarse
          { type: 'TRIGGER_NEXT_WORKFLOW', workflowId: 'tpl-1', delay: 0 },
          // Inmediato
          { type: 'TRIGGER_NEXT_WORKFLOW', workflowId: 'tpl-cierre', delay: 0 },
          // Diferido vía Inngest
          { type: 'TRIGGER_NEXT_WORKFLOW', workflowId: 'tpl-auditoria', delay: 120 },
        ],
      },
    });

    await WorkflowActionRunner.runCompletionActions('inst-1', 'user-1');

    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('bucle infinito'));
    expect(mocks.createExecution).toHaveBeenCalledTimes(1);
    expect(mocks.createExecution).toHaveBeenCalledWith(
      'tpl-cierre',
      'branch-1',
      'user-1',
      null,
      undefined,
      'comp-1'
    );
    expect(mocks.inngestSend).toHaveBeenCalledWith({
      name: 'workflow/next.triggered',
      data: expect.objectContaining({
        templateId: 'tpl-auditoria',
        branchId: 'branch-1',
        companyId: 'comp-1',
        delaySeconds: 120,
      }),
    });
    warnSpy.mockRestore();
  });

  it('CREATE_MAINTENANCE_TICKET, CREATE_INCIDENT_RECORD, UPDATE_BRANCH_STATUS y UPDATE_EMPLOYEE_STATUS persisten con aislamiento multi-tenant', async () => {
    mocks.setState({
      template: {
        id: 'tpl-1',
        companyId: 'comp-1',
        completionActions: [
          {
            type: 'CREATE_MAINTENANCE_TICKET',
            priority: 'URGENT',
            assignTo: 'TECHNICAL_SERVICE',
            message: 'Revisar extractor de cocina',
          },
          {
            type: 'CREATE_INCIDENT_RECORD',
            priority: 'HIGH',
            message: 'Acta formal de desviación sanitaria',
          },
          {
            type: 'UPDATE_BRANCH_STATUS',
            status: 'OPEN',
          },
          {
            type: 'UPDATE_EMPLOYEE_STATUS',
            status: 'VERIFIED',
            validFor: 480,
          },
        ],
      },
    });

    await WorkflowActionRunner.runCompletionActions('inst-1', 'user-1');

    const alertInsert = mocks.insertedRecords.find((r) => r.table === equipmentAlerts);
    expect(alertInsert?.values).toMatchObject({
      companyId: 'comp-1',
      branchId: 'branch-1',
      severity: 'CRITICAL',
    });

    const incidentInsert = mocks.insertedRecords.find((r) => r.table === incidents);
    expect(incidentInsert?.values).toMatchObject({
      instanceId: 'inst-1',
      branchId: 'branch-1',
      severity: 'HIGH',
      title: 'Acta formal de desviación sanitaria',
      metadata: expect.objectContaining({ companyId: 'comp-1' }),
    });

    const branchUpdate = mocks.updatedRecords.find((r) => r.table === workflowInstances);
    expect(branchUpdate?.values).toMatchObject({
      data: expect.objectContaining({
        branchOperationalStatus: expect.objectContaining({
          status: 'OPEN',
          branchId: 'branch-1',
          companyId: 'comp-1',
        }),
      }),
    });

    expect(mocks.logEmployeeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'BRANCH_STATUS',
        entityId: 'branch-1',
      })
    );
    expect(mocks.logEmployeeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'EMPLOYEE_STATUS',
        userId: 'user-1',
        newValue: expect.objectContaining({ status: 'VERIFIED', validForMinutes: 480 }),
      })
    );
  });

  it('aísla fallos de una acción para que las acciones siguientes sigan ejecutándose', async () => {
    mocks.createExecution.mockRejectedValueOnce(new Error('Plantilla destino no encontrada'));

    mocks.setState({
      template: {
        id: 'tpl-1',
        companyId: 'comp-1',
        completionActions: [
          { type: 'TRIGGER_NEXT_WORKFLOW', workflowId: 'tpl-rota', delay: 0 },
          {
            type: 'CREATE_MAINTENANCE_TICKET',
            priority: 'HIGH',
            message: 'Debe ejecutarse aunque falle la anterior',
          },
        ],
      },
    });

    await WorkflowActionRunner.runCompletionActions('inst-1', 'user-1');

    const alertInsert = mocks.insertedRecords.find((r) => r.table === equipmentAlerts);
    expect(alertInsert).toBeDefined();
  });

  it('findStepByRoleOrId prioriza config.role sobre stepId fijo legado', () => {
    const steps = [
      { stepId: 'paso-8', value: 'Aceptar' },
      { stepId: 'custom-decision', value: 'Rechazar', definition: { config: { role: 'decision' } } },
    ];
    expect(findStepByRoleOrId(steps, 'decision', 'paso-8')?.stepId).toBe('custom-decision');
    expect(findStepByRoleOrId([{ stepId: 'paso-8', value: 'Aceptar' }], 'decision', 'paso-8')?.stepId).toBe('paso-8');
  });
});
