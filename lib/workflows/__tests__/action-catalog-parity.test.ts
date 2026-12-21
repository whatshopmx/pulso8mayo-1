import { describe, expect, it } from 'vitest';
import {
  COMPLETION_ACTION_TYPES,
  STEP_ACTION_TYPES,
  SUPPORTED_ESCALATION_CHANNELS,
  SUPPORTED_NOTIFICATION_CHANNELS,
  getCompletionActionType,
  getSelectableCompletionActions,
  getSelectableRuleActions,
  getSelectableStepActions,
  getStepActionType,
} from '@/lib/workflow-actions';
import { normalizeActionType } from '@/lib/workflows/action-normalizer';
import { SUPPORTED_COMPLETION_ACTION_TYPES } from '@/lib/services/workflow-action-runner';

const INCIDENT_ENGINE_HANDLED_CANONICAL_TYPES = new Set([
  'BLOCK',
  'ESCALATE',
  'REQUIRE_REMEDIATION',
  'AUTO_REMINDER',
  'SEND_HOME_PROTOCOL',
  'AUTO_REJECT',
  'SCHEDULE_COMPLIANCE_SERVICE',
  'NOTIFY',
  'NOTIFY_RH',
  'NOTIFY_RH_ANONYMOUS',
  'LOG_VIOLATION',
  'LOG_RETARD',
  'LOG_ABSENCE',
  'CREATE_MAINTENANCE_TICKET',
  'GENERATE_ACTION_PLAN',
]);

const STEP_ACTION_RUNNER_HANDLED_CANONICAL_TYPES = new Set([
  'NOTIFY',
  'NOTIFY_RH',
  'NOTIFY_RH_ANONYMOUS',
  'AUTO_REMINDER',
  'CREATE_MAINTENANCE_TICKET',
  'LOG_RETARD',
  'LOG_ABSENCE',
  'LOG_VIOLATION',
  'SEND_HOME_PROTOCOL',
  'AUTO_REJECT',
]);

describe('Paridad entre catálogos del Builder y runtime (Task 13)', () => {
  it('toda acción seleccionable en COMPLETION_ACTION_TYPES existe en WorkflowActionRunner', () => {
    const supportedSet = new Set<string>(SUPPORTED_COMPLETION_ACTION_TYPES);
    const selectable = getSelectableCompletionActions();

    expect(selectable.length).toBeGreaterThan(0);
    for (const action of selectable) {
      expect(supportedSet.has(action.type)).toBe(true);
    }

    // CREATE_REMEDIATION_PLAN está presente y habilitada
    expect(getCompletionActionType('CREATE_REMEDIATION_PLAN')?.supportedInRuntime).toBe(true);
  });

  it('acciones de completado sin backend aún quedan ocultas del selector pero siguen visibles para plantillas legacy', () => {
    const unimplemented = [
      'SYNC_ACCOUNTING',
      'GENERATE_PDF_REPORT',
      'CREATE_COFEPRIS_REPORT',
      'CREATE_STPS_REPORT',
    ];
    const selectableTypes = new Set(getSelectableCompletionActions().map((a) => a.type));

    for (const type of unimplemented) {
      expect(selectableTypes.has(type)).toBe(false);
      const def = getCompletionActionType(type);
      expect(def).toBeDefined();
      expect(def?.supportedInRuntime).toBe(false);
    }

    expect(COMPLETION_ACTION_TYPES.length).toBeGreaterThan(selectableTypes.size);
  });

  it('toda acción seleccionable en LogicRuleCard tiene handler real en IncidentEngine', () => {
    const selectableRuleActions = getSelectableRuleActions();
    expect(selectableRuleActions.length).toBeGreaterThan(0);

    for (const action of selectableRuleActions) {
      const canonical = normalizeActionType(action.type);
      expect(INCIDENT_ENGINE_HANDLED_CANONICAL_TYPES.has(canonical)).toBe(true);
    }

    // Acciones legacy sin backend no son seleccionables pero siguen en STEP_ACTION_TYPES
    for (const legacyType of ['CREATE_PURCHASE_ORDER', 'CREATE_COFEPRIS_REPORT', 'CREATE_STPS_REPORT']) {
      expect(getStepActionType(legacyType)?.supportedInRuntime).toBe(false);
      expect(selectableRuleActions.some((a) => a.type === legacyType)).toBe(false);
    }
  });

  it('toda acción seleccionable en PropertyEditor (Acciones del Paso) tiene handler real en StepActionRunner', () => {
    const selectableStepActions = getSelectableStepActions();
    expect(selectableStepActions.length).toBeGreaterThan(0);

    for (const action of selectableStepActions) {
      const canonical = normalizeActionType(action.type);
      expect(STEP_ACTION_RUNNER_HANDLED_CANONICAL_TYPES.has(canonical)).toBe(true);
    }

    expect(STEP_ACTION_TYPES.length).toBeGreaterThan(selectableStepActions.length);
  });

  it('solo se habilitan canales soportados por EscalationService y NotificationDispatcher (whatsapp, email, in-app)', () => {
    const expected = ['whatsapp', 'email', 'in-app'];
    expect(SUPPORTED_ESCALATION_CHANNELS.map((c) => c.value)).toEqual(expected);
    expect(SUPPORTED_NOTIFICATION_CHANNELS.map((c) => c.value)).toEqual(expected);

    const completionNotify = getCompletionActionType('SEND_NOTIFICATION');
    const completionChannelField = completionNotify?.fields.find((f) => f.name === 'channel');
    expect(completionChannelField?.options?.map((o) => o.value)).toEqual(expected);

    const stepNotify = getStepActionType('SEND_NOTIFICATION');
    const stepChannelField = stepNotify?.fields.find((f) => f.name === 'channel');
    expect(stepChannelField?.options?.map((o) => o.value)).toEqual(expected);
  });
});
