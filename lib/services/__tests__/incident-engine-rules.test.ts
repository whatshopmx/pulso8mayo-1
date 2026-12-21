import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const insertedIncidents: Record<string, unknown>[] = [];
  const updatedTables: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  const notifyRoles = vi.fn().mockResolvedValue(undefined);
  const requestExceptionSync = vi.fn().mockResolvedValue(undefined);
  const createActionPlanFromWorkflow = vi.fn().mockResolvedValue(undefined);
  const logEmployeeAction = vi.fn().mockResolvedValue(undefined);
  const handleExternalServiceStep = vi.fn().mockResolvedValue(undefined);
  const inngestSend = vi.fn().mockResolvedValue(undefined);

  const instanceRow = {
    id: 'inst-1',
    branchId: 'branch-1',
    workflowTemplateId: 'tpl-1',
    data: {},
    status: 'IN_PROGRESS',
  };

  const selectResultQueue: unknown[][] = [];

  const db = {
    select: vi.fn(() => {
      const result = selectResultQueue.shift() ?? [instanceRow];
      const chain = {
        from: vi.fn(() => chain),
        where: vi.fn(() => chain),
        limit: vi.fn(async () => result),
        orderBy: vi.fn(async () => result),
        then: (resolve: (value: unknown) => void, reject?: (err: unknown) => void) =>
          Promise.resolve(result).then(resolve, reject),
      };
      return chain;
    }),
    insert: vi.fn(() => ({
      values: vi.fn((val: Record<string, unknown>) => ({
        returning: vi.fn(async () => {
          const row = {
            id: `inc-${insertedIncidents.length + 1}`,
            createdAt: new Date('2026-12-21T10:00:00Z'),
            ...val,
          };
          insertedIncidents.push(row);
          return [row];
        }),
      })),
    })),
    update: vi.fn((table: unknown) => ({
      set: vi.fn((values: Record<string, unknown>) => ({
        where: vi.fn(async () => {
          updatedTables.push({ table, values });
          return [];
        }),
      })),
    })),
    execute: vi.fn(async () => ({ rows: [{ '?column?': 1 }] })),
    query: {
      workflowTemplates: {
        findFirst: vi.fn(async () => ({
          id: 'tpl-1',
          steps: [],
        })),
      },
    },
  };

  return {
    db,
    insertedIncidents,
    updatedTables,
    selectResultQueue,
    instanceRow,
    notifyRoles,
    requestExceptionSync,
    createActionPlanFromWorkflow,
    logEmployeeAction,
    handleExternalServiceStep,
    inngestSend,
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
vi.mock('@/lib/services/remediation-service', () => ({
  RemediationService: {
    handleExternalServiceStep: mocks.handleExternalServiceStep,
    startRemediationProtocol: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: mocks.inngestSend,
  },
}));

import { IncidentEngine, type WorkflowStep } from '@/lib/services/incident-engine';
import { workflowInstances } from '@/lib/db/schema';

describe('IncidentEngine — reglas lógicas y normalización de acciones', () => {
  beforeEach(() => {
    mocks.insertedIncidents.length = 0;
    mocks.updatedTables.length = 0;
    mocks.selectResultQueue.length = 0;
    vi.clearAllMocks();
  });

  describe('evaluateCondition', () => {
    it('evalúa tanto value > 5 como el alias valor > 5', () => {
      expect(IncidentEngine.evaluateCondition('value > 5', { value: 8 })).toBe(true);
      expect(IncidentEngine.evaluateCondition('valor > 5', { value: 8 })).toBe(true);
      expect(IncidentEngine.evaluateCondition('valor > 5', { value: 3 })).toBe(false);
    });

    it('soporta comparaciones legadas sí/no y booleanas sin romper textos compuestos', () => {
      expect(IncidentEngine.evaluateCondition("valor == 'si'", { value: 'SI' })).toBe(true);
      expect(IncidentEngine.evaluateCondition("valor == 'no'", { value: 'NO' })).toBe(true);
      expect(IncidentEngine.evaluateCondition("value == 'Sí'", { value: true })).toBe(true);
      expect(IncidentEngine.evaluateCondition('value == true', { value: 'Sí' })).toBe(true);
      expect(IncidentEngine.evaluateCondition('value == false', { value: 'no' })).toBe(true);
      expect(
        IncidentEngine.evaluateCondition("value == 'No apto'", { value: 'No apto' })
      ).toBe(true);
      expect(
        IncidentEngine.evaluateCondition(
          "value == 'Nunca' || value == 'No - más de 12 meses'",
          { value: 'No - más de 12 meses' }
        )
      ).toBe(true);
    });
  });

  describe('severity PASS', () => {
    it('no crea ningún incidente cuando la regla coincidente tiene severity PASS', async () => {
      const step: WorkflowStep = {
        id: 'step-temp',
        title: 'Temperatura',
        logicRules: [
          {
            id: 'rule-pass',
            condition: 'value <= 4',
            severity: 'PASS',
            message: 'Temperatura dentro de rango',
          },
        ],
      };

      mocks.selectResultQueue.push([mocks.instanceRow], []);

      const created = await IncidentEngine.checkIncidentConditions(
        'inst-1',
        'step-temp',
        3,
        undefined,
        'user-1',
        step
      );

      expect(created).toEqual([]);
      expect(mocks.insertedIncidents).toHaveLength(0);
      expect(mocks.db.insert).not.toHaveBeenCalled();
    });

    it('createIncident devuelve null si se invoca directamente con severity PASS', async () => {
      const result = await IncidentEngine.createIncident(
        'inst-1',
        'step-temp',
        {
          id: 'rule-pass',
          condition: 'value <= 4',
          severity: 'PASS',
          message: 'OK',
        },
        { value: 3, userId: 'user-1', branchId: 'branch-1' }
      );

      expect(result).toBeNull();
      expect(mocks.db.insert).not.toHaveBeenCalled();
    });
  });

  describe('executeRuleActions con objetos del Builder y strings legados', () => {
    it('ejecuta BLOCK_WORKFLOW_COMPLETION y SEND_NOTIFICATION usando parámetros del objeto', async () => {
      mocks.selectResultQueue.push([mocks.instanceRow]);

      const incident = await IncidentEngine.createIncident(
        'inst-1',
        'step-temp',
        {
          id: 'rule-builder-1',
          condition: 'value > 5',
          severity: 'WARNING',
          message: 'Temperatura fuera de rango',
          actions: [
            { type: 'BLOCK_WORKFLOW_COMPLETION' },
            {
              type: 'SEND_NOTIFICATION',
              target: 'GERENTE, OWNER',
              channel: 'email',
              message: 'Alerta crítica de refrigerador',
            },
          ],
        },
        { value: 9, userId: 'user-1', branchId: 'branch-1' }
      );

      expect(incident).not.toBeNull();
      expect(mocks.insertedIncidents).toHaveLength(1);

      const blockedUpdate = mocks.updatedTables.find(
        (u) => u.table === workflowInstances && u.values.status === 'BLOCKED'
      );
      expect(blockedUpdate).toBeDefined();

      expect(mocks.notifyRoles).toHaveBeenCalledWith(
        'branch-1',
        ['GERENTE', 'OWNER'],
        'Alerta crítica de refrigerador',
        'email'
      );
    });

    it('detecta GENERATE_ACTION_PLAN en formato objeto del Builder para autogenerar plan de acción', async () => {
      mocks.selectResultQueue.push([mocks.instanceRow]);

      await IncidentEngine.createIncident(
        'inst-1',
        'step-nom035',
        {
          id: 'rule-plan',
          condition: 'value > 3',
          severity: 'WARNING',
          message: 'Riesgo psicosocial detectado',
          actions: [{ type: 'GENERATE_ACTION_PLAN', message: 'Plan correctivo' }],
        },
        { value: 4, userId: 'user-1', branchId: 'branch-1' }
      );

      expect(mocks.createActionPlanFromWorkflow).toHaveBeenCalledWith(
        'inst-1',
        'rule-plan',
        'Riesgo psicosocial detectado',
        'user-1'
      );
    });

    it('ejecuta SCHEDULE_COMPLIANCE_SERVICE leyendo complianceServiceType del objeto de acción', async () => {
      mocks.selectResultQueue.push([mocks.instanceRow]);

      await IncidentEngine.createIncident(
        'inst-1',
        'step-plagas',
        {
          id: 'rule-plagas',
          condition: 'value == true',
          severity: 'WARNING',
          message: 'Evidencia de plagas',
          actions: [
            {
              type: 'SCHEDULE_COMPLIANCE_SERVICE',
              complianceServiceType: 'FUMIGACION',
              message: 'Programar fumigación urgente',
            },
          ],
        },
        { value: true, userId: 'user-1', branchId: 'branch-1' }
      );

      expect(mocks.handleExternalServiceStep).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'inc-1' }),
        expect.objectContaining({
          type: 'external_service',
          complianceServiceType: 'FUMIGACION',
          instruction: 'Programar fumigación urgente',
        })
      );
    });
  });
});
