import { describe, expect, it } from 'vitest';
import {
  evaluateStepVisibility,
  findHiddenStepIdsToSkip,
  type StepWithConditionalLogic,
} from '@/lib/workflows/step-visibility';

describe('step-visibility (Task 6)', () => {
  it('muestra el paso por defecto cuando no hay conditionalLogic o falta fieldId', () => {
    expect(evaluateStepVisibility({}, {})).toBe(true);
    expect(evaluateStepVisibility({ conditionalLogic: null }, {})).toBe(true);
    expect(
      evaluateStepVisibility({ conditionalLogic: { fieldId: '', operator: 'equals', value: 'si' } }, {})
    ).toBe(true);
  });

  it('soporta equals y not_equals con booleanos, sí/no, números y strings', () => {
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'equals', value: 'si' } },
        { s1: 'SI' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'equals', value: 'si' } },
        { s1: false }
      )
    ).toBe(false);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'equals', value: 'no' } },
        { s1: 'NO' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'not_equals', value: 'si' } },
        { s1: 'NO' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'equals', value: '10' } },
        { s1: 10 }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'equals', value: 'Proveedor' } },
        { s1: '"proveedor"' }
      )
    ).toBe(true);
  });

  it('soporta contains en strings, arrays y mapas JSON de checkboxes', () => {
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'contains', value: 'fuga' } },
        { s1: 'Posible fuga de gas en cocina' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'contains', value: 'Guantes' } },
        { s1: JSON.stringify({ Cofia: true, Guantes: true, Cubrebocas: false }) }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 's1', operator: 'contains', value: 'Cubrebocas' } },
        { s1: JSON.stringify({ Cofia: true, Guantes: true, Cubrebocas: false }) }
      )
    ).toBe(false);
  });

  it('soporta greater_than y less_than con valores numéricos normalizados', () => {
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'temp', operator: 'greater_than', value: '4' } },
        { temp: '6.5' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'temp', operator: 'greater_than', value: 4 } },
        { temp: 2 }
      )
    ).toBe(false);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'temp', operator: 'less_than', value: 0 } },
        { temp: '-18' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'temp', operator: 'less_than', value: 0 } },
        { temp: 'texto-invalido' }
      )
    ).toBe(false);
  });

  it('soporta is_empty e is_not_empty incluyendo mapas de checkboxes vacíos', () => {
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'nota', operator: 'is_empty' } },
        { nota: '' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'nota', operator: 'is_empty' } },
        { nota: JSON.stringify({ A: false, B: false }) }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'nota', operator: 'is_not_empty' } },
        { nota: 'Observación registrada' }
      )
    ).toBe(true);
    expect(
      evaluateStepVisibility(
        { conditionalLogic: { fieldId: 'nota', operator: 'is_not_empty' } },
        {}
      )
    ).toBe(false);
  });

  it('findHiddenStepIdsToSkip marca como SKIPPED pasos ocultos cuyo paso fuente ya se respondió, sin adelantar pasos no respondidos', () => {
    const steps: StepWithConditionalLogic[] = [
      { id: 'step-1' },
      {
        id: 'step-2',
        conditionalLogic: { fieldId: 'step-1', operator: 'equals', value: 'si' },
      },
      {
        id: 'step-3',
        conditionalLogic: { fieldId: 'step-2', operator: 'is_not_empty' },
      },
      {
        id: 'step-4',
      },
      {
        id: 'step-5',
        conditionalLogic: { fieldId: 'step-4', operator: 'equals', value: 'si' },
      },
    ];

    const toSkip = findHiddenStepIdsToSkip(steps, [
      { stepId: 'step-1', status: 'COMPLETED', value: 'NO' },
      { stepId: 'step-2', status: 'PENDING', value: null },
      { stepId: 'step-3', status: 'PENDING', value: null },
      { stepId: 'step-4', status: 'PENDING', value: null },
      { stepId: 'step-5', status: 'PENDING', value: null },
    ]);

    // step-2 se oculta por step-1 = NO, y en cascada step-3 también se oculta porque step-2 quedó SKIPPED (vacío).
    // step-5 NO se oculta aún porque step-4 sigue PENDING.
    expect(toSkip).toEqual(['step-2', 'step-3']);
  });
});
