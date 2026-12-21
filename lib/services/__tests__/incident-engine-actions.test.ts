import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const insertedAlerts: Record<string, unknown>[] = [];
  const metadataPatches: unknown[] = [];
  const notifyRoles = vi.fn().mockResolvedValue(undefined);
  const requestExceptionSync = vi.fn().mockResolvedValue(undefined);
  const createActionPlanFromWorkflow = vi.fn().mockResolvedValue(undefined);
  const logEmployeeAction = vi.fn().mockResolvedValue(undefined);
  const inngestSend = vi.fn().mockResolvedValue(undefined);

  const instanceRow = {
    id: 'inst-1',
    branchId: 'branch-1',
    workflowTemplateId: 'tpl-1',
    data: {},
    status: 'IN_PROGRESS',
  };

  const branchRow = {
    companyId: 'comp-1',
  };

  const selectResultQueue: unknown[][] = [];
  let incidentFindFirstResult: { status: string } | null = { status: 'DETECTED' };
  let instanceFindFirstResult: { status: string } | null = { status: 'IN_PROGRESS' };

  const db = {
    select: vi.fn(() => {
      const result = selectResultQueue.shift() ?? [instanceRow];
      const chain = {
        from: vi.fn(() => chain),
        where: vi.fn(() => chain),
        limit: vi.fn(async () => result),
      };
      return chain;
    }),
    insert: vi.fn(() => ({
      values: vi.fn((val: Record<string, unknown>) => ({
        returning: vi.fn(async () => {
          const isAlert =
            typeof val.alertType === 'string' && val.alertType === 'EQUIPMENT_FAILURE';
          const row = {
            id: isAlert ? `alert-${insertedAlerts.length + 1}` : 'inc-1',
            createdAt: new Date('2026-12-21T10:00:00Z'),
            ...val,
          };
          if (isAlert) {
            insertedAlerts.push(row);
          }
          return [row];
        }),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => ({
        where: vi.fn(async () => {
          metadataPatches.push(values);
          return [];
        }),
      })),
    })),
    execute: vi.fn(async () => ({ rows: [{ '?column?': 1 }] })),
    query: {
      incidents: {
        findFirst: vi.fn(async () => incidentFindFirstResult),
      },
      workflowInstances: {
        findFirst: vi.fn(async () => instanceFindFirstResult),
      },
    },
  };

  return {
    db,
    insertedAlerts,
    metadataPatches,
    selectResultQueue,
    instanceRow,
    branchRow,
    notifyRoles,
    requestExceptionSync,
    createActionPlanFromWorkflow,
    logEmployeeAction,
    inngestSend,
    setIncidentStatus: (val: { status: string } | null) => {
      incidentFindFirstResult = val;
    },
    setInstanceStatus: (val: { status: string } | null) => {
      instanceFindFirstResult = val;
    },
  };
});

vi.mock('@/lib/db', () => ({ db: mocks.db }));
vi.mock('@/lib/services/exception-sync-trigger', () => ({
  requestExceptionSync: mocks.requestExceptionSync,
}));
vi.mock('@/lib/services/escalation-service', () => ({
  EscalationService: {
    notifyRoles: mocks.notifyRoles,
    cancelEscalation: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@/lib/services/compliance/nom035-service', () => ({
  NOM035Service: {
    createActionPlanFromWorkflow: mocks.createActionPlanFromWorkflow,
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
    createFunction: vi.fn((config: unknown, handler: unknown) => ({ config, handler })),
  },
}));

import { IncidentEngine } from '@/lib/services/incident-engine';
import {
  clampReminderDelaySeconds,
  deliverWorkflowReminder,
} from '@/lib/inngest/functions/step-reminder';

describe('IncidentEngine — handlers de rule.actions (Task 4)', () => {
  beforeEach(() => {
    mocks.insertedAlerts.length = 0;
    mocks.metadataPatches.length = 0;
    mocks.selectResultQueue.length = 0;
    mocks.setIncidentStatus({ status: 'DETECTED' });
    mocks.setInstanceStatus({ status: 'IN_PROGRESS' });
    vi.clearAllMocks();
  });

  it('AUTO_REMINDER agenda un evento durable workflow/reminder.requested en Inngest sin bloquear', async () => {
    mocks.selectResultQueue.push([mocks.instanceRow]);

    await IncidentEngine.createIncident(
      'inst-1',
      'step-1',
      {
        id: 'rule-rem',
        condition: 'value > 5',
        severity: 'WARNING',
        message: 'Temperatura alta',
        actions: [
          {
            type: 'AUTO_REMINDER',
            delay: 60,
            message: 'Volver a medir temperatura en 1 minuto',
            target: 'GERENTE, SUPERVISOR',
            channel: 'email',
          },
        ],
      },
      { value: 8, userId: 'user-1', branchId: 'branch-1' }
    );

    expect(mocks.inngestSend).toHaveBeenCalledWith({
      name: 'workflow/reminder.requested',
      data: expect.objectContaining({
        instanceId: 'inst-1',
        branchId: 'branch-1',
        stepId: 'step-1',
        incidentId: 'inc-1',
        delaySeconds: 60,
        message: 'Volver a medir temperatura en 1 minuto',
        targetRoles: ['GERENTE', 'SUPERVISOR'],
        channel: 'email',
      }),
    });
    expect(mocks.metadataPatches.length).toBeGreaterThan(0);
  });

  it('CREATE_MAINTENANCE_TICKET respeta priority, assignTo y message configurados en la acción', async () => {
    mocks.selectResultQueue.push([mocks.instanceRow], [mocks.branchRow]);

    await IncidentEngine.createIncident(
      'inst-1',
      'step-refri',
      {
        id: 'rule-maint',
        condition: 'value > 6',
        severity: 'WARNING',
        message: 'Refrigerador tibio',
        actions: [
          {
            type: 'CREATE_MAINTENANCE_TICKET',
            priority: 'URGENT',
            assignTo: 'TECHNICAL_SERVICE',
            message: 'Revisar compresor principal de cámara fría',
          },
        ],
      },
      { value: 10, userId: 'user-1', branchId: 'branch-1' }
    );

    expect(mocks.insertedAlerts).toHaveLength(1);
    expect(mocks.insertedAlerts[0]).toMatchObject({
      companyId: 'comp-1',
      branchId: 'branch-1',
      severity: 'CRITICAL',
      title: 'Refrigerador tibio',
    });
    expect(String(mocks.insertedAlerts[0].description)).toContain(
      'Revisar compresor principal de cámara fría'
    );
    expect(String(mocks.insertedAlerts[0].description)).toContain(
      'Asignado a: TECHNICAL_SERVICE'
    );
  });

  it('SEND_HOME_PROTOCOL (y alias legacy SEND_HOME) deja rastro en metadata, auditoría y notificación', async () => {
    mocks.selectResultQueue.push([mocks.instanceRow]);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await IncidentEngine.createIncident(
      'inst-1',
      'step-higiene',
      {
        id: 'rule-home',
        condition: 'value == false',
        severity: 'HIGH',
        message: 'Síntomas de enfermedad',
        actions: [
          {
            type: 'SEND_HOME_PROTOCOL',
            message: 'Enviar al colaborador a casa y solicitar alta médica',
          },
        ],
      },
      { value: false, userId: 'emp-42', branchId: 'branch-1' }
    );

    expect(mocks.logEmployeeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'emp-42',
        entityType: 'SEND_HOME_PROTOCOL',
        entityId: 'inc-1',
        reason: 'Enviar al colaborador a casa y solicitar alta médica',
      })
    );
    expect(mocks.notifyRoles).toHaveBeenCalledWith(
      'branch-1',
      ['GERENTE', 'ADMIN'],
      expect.stringContaining('Enviar al colaborador a casa'),
      'whatsapp'
    );
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('sin implementación'));
    warnSpy.mockRestore();
  });

  it('AUTO_REJECT deja rastro auditable en metadata, AuditService y notificación sin caer en default', async () => {
    mocks.selectResultQueue.push([mocks.instanceRow]);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await IncidentEngine.createIncident(
      'inst-1',
      'step-recepcion',
      {
        id: 'rule-reject',
        condition: 'value > 8',
        severity: 'WARNING',
        message: 'Lote fuera de temperatura',
        actions: [
          {
            type: 'AUTO_REJECT',
            message: 'Rechazar mercancía automáticamente en recepción',
          },
        ],
      },
      { value: 12, userId: 'emp-7', branchId: 'branch-1' }
    );

    expect(mocks.logEmployeeAction).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'emp-7',
        entityType: 'AUTO_REJECT',
        entityId: 'inc-1',
        reason: 'Rechazar mercancía automáticamente en recepción',
      })
    );
    expect(mocks.notifyRoles).toHaveBeenCalledWith(
      'branch-1',
      ['GERENTE'],
      expect.stringContaining('Rechazo automático'),
      'whatsapp'
    );
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('sin implementación'));
    warnSpy.mockRestore();
  });

  it('deliverWorkflowReminder omite notificación si el incidente ya está RESOLVED y entrega si sigue activo', async () => {
    expect(clampReminderDelaySeconds(-10)).toBe(0);
    expect(clampReminderDelaySeconds(60)).toBe(60);

    mocks.setIncidentStatus({ status: 'RESOLVED' });
    const skipped = await deliverWorkflowReminder({
      instanceId: 'inst-1',
      branchId: 'branch-1',
      incidentId: 'inc-1',
      message: 'Revisar cámara fría',
    });
    expect(skipped).toEqual({ delivered: false, skipped: true, reason: 'incident_resolved' });
    expect(mocks.notifyRoles).not.toHaveBeenCalled();

    mocks.setIncidentStatus({ status: 'DETECTED' });
    const delivered = await deliverWorkflowReminder({
      instanceId: 'inst-1',
      branchId: 'branch-1',
      incidentId: 'inc-1',
      message: 'Revisar cámara fría',
      targetRoles: ['SUPERVISOR'],
      channel: 'email',
    });
    expect(delivered.delivered).toBe(true);
    expect(mocks.notifyRoles).toHaveBeenCalledWith(
      'branch-1',
      ['SUPERVISOR'],
      '⏰ Recordatorio: Revisar cámara fría',
      'email'
    );
  });
});
