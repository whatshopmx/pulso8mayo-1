import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeAction,
  normalizeActions,
  normalizeTargetList,
} from '@/lib/workflows/action-normalizer';
import { findDeclaredActionFollowUp } from '@/lib/services/incident-action-catalog';

function listTemplateJsonFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTemplateJsonFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('action-normalizer', () => {
  it('normaliza string "BLOCK" y objeto { type: "BLOCK_WORKFLOW_COMPLETION" } al mismo tipo canónico BLOCK', () => {
    const fromString = normalizeAction('BLOCK');
    const fromObject = normalizeAction({ type: 'BLOCK_WORKFLOW_COMPLETION' });

    expect(fromString).toEqual({ type: 'BLOCK', rawType: 'BLOCK' });
    expect(fromObject).toEqual({
      type: 'BLOCK',
      rawType: 'BLOCK_WORKFLOW_COMPLETION',
    });
    expect(fromString?.type).toBe(fromObject?.type);
  });

  it('normaliza SEND_NOTIFICATION preservando target[] (desde string), channel y message', () => {
    const result = normalizeAction({
      type: 'SEND_NOTIFICATION',
      target: 'GERENTE, OWNER',
      channel: 'Email',
      message: 'Hola',
    });

    expect(result).toEqual({
      type: 'NOTIFY',
      rawType: 'SEND_NOTIFICATION',
      target: ['GERENTE', 'OWNER'],
      channel: 'email',
      message: 'Hola',
    });
  });

  it('normaliza alias legados de plantillas JSON', () => {
    expect(normalizeAction('CREATE_REMEDIATION_PLAN')).toEqual({
      type: 'GENERATE_ACTION_PLAN',
      rawType: 'CREATE_REMEDIATION_PLAN',
    });
    expect(normalizeAction('GENERATE_NOM035_ACTION_PLAN')).toEqual({
      type: 'GENERATE_ACTION_PLAN',
      rawType: 'GENERATE_NOM035_ACTION_PLAN',
    });
    expect(normalizeAction('SEND_HOME')).toEqual({
      type: 'SEND_HOME_PROTOCOL',
      rawType: 'SEND_HOME',
    });
    expect(normalizeAction('NOTIFY_SUPERVISOR')).toEqual({
      type: 'NOTIFY',
      rawType: 'NOTIFY_SUPERVISOR',
      target: ['SUPERVISOR'],
    });
  });

  it('preserva parámetros adicionales de objetos RuleAction', () => {
    const result = normalizeAction({
      type: 'CREATE_MAINTENANCE_TICKET',
      priority: 'urgent',
      assignTo: 'TECHNICAL_SERVICE',
      message: 'Compresor fuera de rango',
      equipmentId: 'eq-123',
      delay: '60',
      item: 'Filtro',
      quantity: 2,
      complianceServiceType: 'fumigacion',
    });

    expect(result).toEqual({
      type: 'CREATE_MAINTENANCE_TICKET',
      rawType: 'CREATE_MAINTENANCE_TICKET',
      priority: 'URGENT',
      assignTo: 'TECHNICAL_SERVICE',
      message: 'Compresor fuera de rango',
      equipmentId: 'eq-123',
      delay: 60,
      item: 'Filtro',
      quantity: 2,
      complianceServiceType: 'fumigacion',
    });
  });

  it('filtra entradas inválidas de forma segura sin lanzar excepciones', () => {
    expect(normalizeAction(null)).toBeNull();
    expect(normalizeAction(undefined)).toBeNull();
    expect(normalizeAction({})).toBeNull();
    expect(normalizeAction({ type: '   ' })).toBeNull();
    expect(normalizeAction('')).toBeNull();
    expect(normalizeAction(123)).toBeNull();
    expect(normalizeAction([])).toBeNull();

    expect(
      normalizeActions([null, undefined, {}, 'BLOCK', { type: 'ESCALATE' }, 42])
    ).toEqual([
      { type: 'BLOCK', rawType: 'BLOCK' },
      { type: 'ESCALATE', rawType: 'ESCALATE' },
    ]);
    expect(normalizeActions('not-an-array')).toEqual([]);
  });

  it('normaliza listas de target en string o array', () => {
    expect(normalizeTargetList(['GERENTE', 'OWNER, RH'])).toEqual([
      'GERENTE',
      'OWNER',
      'RH',
    ]);
    expect(normalizeTargetList('  GERENTE , , OWNER ')).toEqual([
      'GERENTE',
      'OWNER',
    ]);
    expect(normalizeTargetList('')).toBeUndefined();
    expect(normalizeTargetList([])).toBeUndefined();
  });

  it('normaliza todas las acciones declaradas en las plantillas JSON reales del repositorio', () => {
    const templatesDir = path.resolve(process.cwd(), 'templates');
    const files = listTemplateJsonFiles(templatesDir);
    expect(files.length).toBeGreaterThan(0);

    let totalActions = 0;
    for (const file of files) {
      const content = JSON.parse(fs.readFileSync(file, 'utf8'));
      const steps = content.steps || content.pasos || [];
      for (const step of steps) {
        for (const rule of step.logicRules || []) {
          if (!Array.isArray(rule.actions)) continue;
          const normalized = normalizeActions(rule.actions);
          expect(normalized.length).toBe(rule.actions.length);
          totalActions += normalized.length;
        }
      }
    }

    expect(totalActions).toBeGreaterThan(0);
  });

  it('integra normalizeActions en findDeclaredActionFollowUp para ambos formatos y alias', () => {
    const fromBuilder = findDeclaredActionFollowUp([
      { type: 'SEND_NOTIFICATION', target: 'GERENTE' },
      { type: 'BLOCK_WORKFLOW_COMPLETION' },
    ]);
    expect(fromBuilder?.actionType).toBe('BLOCK');
    expect(fromBuilder?.label).toContain('bloqueo');

    const fromLegacySendHome = findDeclaredActionFollowUp(['SEND_HOME']);
    expect(fromLegacySendHome?.actionType).toBe('SEND_HOME_PROTOCOL');

    const fromLegacyPlan = findDeclaredActionFollowUp(['CREATE_REMEDIATION_PLAN']);
    expect(fromLegacyPlan?.actionType).toBe('GENERATE_ACTION_PLAN');
    expect(fromLegacyPlan?.label).toContain('remediación');
  });
});
