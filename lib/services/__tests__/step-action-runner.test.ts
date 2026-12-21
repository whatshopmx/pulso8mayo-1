import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const insertedAlerts: Record<string, unknown>[] = [];
  const notifyRoles = vi.fn().mockResolvedValue(undefined);
  const logEmployeeAction = vi.fn().mockResolvedValue(undefined);
  const inngestSend = vi.fn().mockResolvedValue(undefined);

  const db = {
    select: vi.fn(() => {
      const chain = {
        from: vi.fn(() => chain),
        where: vi.fn(() => chain),
        limit: vi.fn(async () => [{ companyId: 'comp-from-branch' }]),
      };
      return chain;
    }),
    insert: vi.fn(() => ({
      values: vi.fn(async (val: Record<string, unknown>) => {
        insertedAlerts.push(val);
        return [val];
      }),
    })),
  };

  return {
    db,
    insertedAlerts,
    notifyRoles,
    logEmployeeAction,
    inngestSend,
  };
});

vi.mock('@/lib/db', () => ({ db: mocks.db }));
vi.mock('@/lib/services/escalation-service', () => ({
  EscalationService: {
    notifyRoles: mocks.notifyRoles,
  },
}));
vi.mock('@/lib/services/audit-service', () => ({
  AuditService: {
    logEmployeeAction: mocks.logEmployeeAction,
  },
}));
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: mocks.inngestSend,
  },
}));

import { StepActionRunner } from '@/lib/services/step-action-runner';

describe('StepActionRunner (Task 5)', () => {
  beforeEach(() => {
    mocks.insertedAlerts.length = 0;
    vi.clearAllMocks();
  });

  it('no realiza consultas a BD cuando el paso no tiene actions o el arreglo está vacío', async () => {
    const emptyResult = await StepActionRunner.runStepActions(
      { id: 'step-1', title: 'Limpieza', actions: [] },
      { instanceId: 'inst-1', branchId: 'branch-1', stepId: 'step-1' }
    );
    const missingResult = await StepActionRunner.runStepActions(
      { id: 'step-1', title: 'Limpieza' },
      { instanceId: 'inst-1', branchId: 'branch-1', stepId: 'step-1' }
    );

    expect(emptyResult).toEqual({
      skippedBecauseAlreadyCompleted: false,
      executedCount: 0,
      failedCount: 0,
      results: [],
    });
    expect(missingResult.executedCount).toBe(0);
    expect(mocks.db.select).not.toHaveBeenCalled();
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.notifyRoles).not.toHaveBeenCalled();
  });

  it('ejecuta acciones normalizadas de notificación, recordatorio, mantenimiento y evento laboral', async () => {
    const result = await StepActionRunner.runStepActions(
      {
        id: 'step-check',
        title: 'Revisión de congelador',
        actions: [
          {
            type: 'SEND_NOTIFICATION',
            target: 'GERENTE, CHEF',
            channel: 'email',
            message: 'Congelador revisado',
          },
          {
            type: 'AUTO_REMINDER',
            delay: 45,
            message: 'Revisar sello en 45s',
          },
          {
            type: 'CREATE_MAINTENANCE_TICKET',
            priority: 'HIGH',
            assignTo: 'TECHNICAL_SERVICE',
            message: 'Empaque desgastado',
          },
          {
            type: 'LOG_RETARD',
            message: 'Registro tardío de apertura',
          },
        ],
      },
      {
        instanceId: 'inst-1',
        branchId: 'branch-1',
        companyId: 'comp-1',
        stepId: 'step-check',
        stepTitle: 'Revisión de congelador',
        stepValue: '-16',
        userId: 'user-9',
        previousStatus: 'PENDING',
      }
    );

    expect(result.executedCount).toBe(4);
    expect(result.failedCount).toBe(0);
    expect(mocks.notifyRoles).toHaveBeenCalledWith(
      'branch-1',
      ['GERENTE', 'CHEF'],
      'Congelador revisado',
      'email'
    );
    expect(mocks.inngestSend).toHaveBeenCalledWith({
      name: 'workflow/reminder.requested',
      data: expect.objectContaining({
        instanceId: 'inst-1',
        branchId: 'branch-1',
        stepId: 'step-check',
        delaySeconds: 45,
        message: 'Revisar sello en 45s',
      }),
    });
    expect(mocks.insertedAlerts).toHaveLength(1);
    expect(mocks.insertedAlerts[0]).toMatchObject({
      companyId: 'comp-1',
      branchId: 'branch-1',
      severity: 'HIGH',
    });
    expect(mocks.logEmployeeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-9',
        entityType: 'LOG_RETARD',
        entityId: 'inst-1:step-check',
      })
    );
  });

  it('aísla errores de una acción para que las demás acciones del paso sigan ejecutándose', async () => {
    mocks.notifyRoles.mockRejectedValueOnce(new Error('WhatsApp offline'));

    const result = await StepActionRunner.runStepActions(
      {
        id: 'step-2',
        title: 'Inspección',
        actions: [
          { type: 'SEND_NOTIFICATION', target: 'GERENTE', message: 'Aviso' },
          { type: 'AUTO_REMINDER', delay: 30, message: 'Seguimiento' },
        ],
      },
      {
        instanceId: 'inst-1',
        branchId: 'branch-1',
        stepId: 'step-2',
        stepTitle: 'Inspección',
        previousStatus: 'IN_PROGRESS',
      }
    );

    expect(result.failedCount).toBe(1);
    expect(result.executedCount).toBe(1);
    expect(result.results[0]).toMatchObject({
      type: 'NOTIFY',
      status: 'failed',
      error: 'WhatsApp offline',
    });
    expect(result.results[1]).toMatchObject({
      type: 'AUTO_REMINDER',
      status: 'executed',
    });
    expect(mocks.inngestSend).toHaveBeenCalledTimes(1);
  });

  it('evita ejecuciones duplicadas si el paso ya estaba COMPLETED', async () => {
    const result = await StepActionRunner.runStepActions(
      {
        id: 'step-3',
        title: 'Apertura',
        actions: [{ type: 'SEND_NOTIFICATION', target: 'OWNER', message: 'Listo' }],
      },
      {
        instanceId: 'inst-1',
        branchId: 'branch-1',
        stepId: 'step-3',
        previousStatus: 'COMPLETED',
      }
    );

    expect(result.skippedBecauseAlreadyCompleted).toBe(true);
    expect(result.executedCount).toBe(0);
    expect(mocks.notifyRoles).not.toHaveBeenCalled();
  });
});
