import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const selectResultQueue: unknown[][] = [];
  const insertedRows: Record<string, unknown>[] = [];
  const updatedRows: Record<string, unknown>[] = [];
  const notifyRoles = vi.fn().mockResolvedValue(undefined);
  const requestExceptionSync = vi.fn().mockResolvedValue(undefined);
  const createActionPlanFromWorkflow = vi.fn().mockResolvedValue(undefined);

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
    insert: vi.fn(() => ({
      values: vi.fn((val: Record<string, unknown>) => ({
        returning: vi.fn(async () => {
          const row = {
            id: `row-${insertedRows.length + 1}`,
            createdAt: new Date('2026-12-21T10:00:00Z'),
            ...val,
          };
          insertedRows.push(row);
          return [row];
        }),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => ({
        where: vi.fn(async () => {
          updatedRows.push(values);
          return [];
        }),
      })),
    })),
    execute: vi.fn(async () => ({ rows: [{ '?column?': 1 }] })),
  };

  return {
    db,
    selectResultQueue,
    insertedRows,
    updatedRows,
    notifyRoles,
    requestExceptionSync,
    createActionPlanFromWorkflow,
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
vi.mock('@/lib/inngest/client', () => ({
  inngest: {
    send: vi.fn().mockResolvedValue(undefined),
  },
}));

import { IncidentEngine } from '@/lib/services/incident-engine';
import { RemediationService } from '@/lib/services/remediation-service';

describe('RemediationProtocol unificado y guard de string legacy (Task 7)', () => {
  beforeEach(() => {
    mocks.selectResultQueue.length = 0;
    mocks.insertedRows.length = 0;
    mocks.updatedRows.length = 0;
    vi.clearAllMocks();
  });

  it('mantiene el incidente en DETECTED si remediationProtocol viene como string legacy', async () => {
    mocks.selectResultQueue.push([
      { id: 'inst-1', branchId: 'branch-1', workflowTemplateId: 'tpl-1', data: {} },
    ]);

    const incident = await IncidentEngine.createIncident(
      'inst-1',
      'step-1',
      {
        id: 'rule-legacy',
        condition: 'value > 5',
        severity: 'WARNING',
        message: 'Temperatura fuera de rango',
        remediationProtocol: 'Ajustar termostato y volver a medir',
      },
      { value: 8, userId: 'user-1', branchId: 'branch-1' }
    );

    expect(incident).not.toBeNull();
    expect(incident?.status).toBe('DETECTED');
  });

  it('transiciona el incidente a IN_REMEDIATION cuando remediationProtocol está habilitado con pasos', async () => {
    mocks.selectResultQueue.push([
      { id: 'inst-1', branchId: 'branch-1', workflowTemplateId: 'tpl-1', data: {} },
    ]);

    const incident = await IncidentEngine.createIncident(
      'inst-1',
      'step-1',
      {
        id: 'rule-guided',
        condition: 'value > 5',
        severity: 'WARNING',
        message: 'Temperatura fuera de rango',
        remediationProtocol: {
          enabled: true,
          type: 'GUIDED_SELF_FIX',
          maxAttempts: 2,
          timeoutMinutes: 15,
          steps: [
            {
              instruction: 'Revisar puertas y esperar 2 minutos',
              waitSeconds: 120,
              verification: { type: 'manual' },
            },
          ],
        },
      },
      { value: 8, userId: 'user-1', branchId: 'branch-1' }
    );

    expect(incident?.status).toBe('IN_REMEDIATION');
  });

  it('validateRemediationCompletion valida los modos manual, ai_photo_verification y value_comparison del Builder', async () => {
    const protocol = {
      enabled: true,
      maxAttempts: 2,
      timeoutMinutes: 20,
      steps: [
        {
          instruction: 'Limpiar superficie',
          waitSeconds: 0,
          verification: { type: 'manual' },
        },
        {
          instruction: 'Tomar foto de evidencia',
          waitSeconds: 0,
          verification: {
            type: 'ai_photo_verification',
            prompt: 'Verifica que esté limpio',
            targetCondition: 'ai_result.passed == true',
          },
        },
        {
          instruction: 'Medir nuevamente temperatura',
          waitSeconds: 60,
          verification: {
            type: 'value_comparison',
            operator: '<=',
            target: 4,
          },
        },
      ],
    };

    const incidentRow = {
      id: 'inc-1',
      branchId: 'branch-1',
      remediationProtocol: protocol,
    };

    // 1. manual
    mocks.selectResultQueue.push([incidentRow]);
    const manualRes = await RemediationService.validateRemediationCompletion(
      'inc-1',
      0,
      'Superficie sanitizada'
    );
    expect(manualRes.passed).toBe(true);

    // 2. ai_photo_verification (pass & fail)
    mocks.selectResultQueue.push([incidentRow]);
    const aiPass = await RemediationService.validateRemediationCompletion(
      'inc-1',
      1,
      'https://cdn.example/photo.jpg',
      { passed: true, reason: 'Superficie limpia' }
    );
    expect(aiPass.passed).toBe(true);

    mocks.selectResultQueue.push([incidentRow]);
    const aiFail = await RemediationService.validateRemediationCompletion(
      'inc-1',
      1,
      'https://cdn.example/dirty.jpg',
      { passed: false, reason: 'Residuos visibles' }
    );
    expect(aiFail.passed).toBe(false);

    // 3. value_comparison con coerción numérica ("10" <= 4 debe fallar, "3.5" <= 4 debe pasar)
    mocks.selectResultQueue.push([incidentRow]);
    const valFail = await RemediationService.validateRemediationCompletion('inc-1', 2, '10');
    expect(valFail.passed).toBe(false);

    mocks.selectResultQueue.push([incidentRow]);
    const valPass = await RemediationService.validateRemediationCompletion('inc-1', 2, '3.5');
    expect(valPass.passed).toBe(true);
  });

  it('startRemediationProtocol detecta pasos external_service configurados vía verification.type', async () => {
    mocks.selectResultQueue.push([], [{ companyId: 'comp-1' }]);

    const result = await RemediationService.startRemediationProtocol({
      id: 'inc-ext',
      branchId: 'branch-1',
      title: 'Presencia de plagas',
      metadata: {},
      remediationProtocol: {
        enabled: true,
        maxAttempts: 1,
        timeoutMinutes: 30,
        steps: [
          {
            instruction: 'Coordinar fumigación extraordinaria',
            waitSeconds: 0,
            verification: {
              type: 'external_service',
              complianceServiceType: 'FUMIGATION',
            },
          },
        ],
      },
    });

    expect(result).toMatchObject({
      incidentId: 'inc-ext',
      requiresExternalService: true,
      serviceType: 'FUMIGATION',
    });
    expect(mocks.notifyRoles).toHaveBeenCalled();
  });
});
