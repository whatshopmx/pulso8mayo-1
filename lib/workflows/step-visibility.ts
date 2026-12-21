/**
 * Evaluador puro de visibilidad condicional (`step.conditionalLogic`) para pasos
 * de workflow.
 *
 * Soporta los 7 operadores expuestos en `PropertyEditor`:
 *   - equals
 *   - not_equals
 *   - contains
 *   - greater_than
 *   - less_than
 *   - is_empty
 *   - is_not_empty
 *
 * Módulo puro: sin dependencias de base de datos ni de React, reutilizable tanto
 * en `WorkflowStepper` (cliente) como en `WorkflowExecutionService` (servidor).
 */

export type ConditionalOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'greater_than'
  | 'less_than'
  | 'is_empty'
  | 'is_not_empty';

export interface StepConditionalLogic {
  fieldId?: string;
  operator?: ConditionalOperator | string;
  value?: unknown;
}

export interface StepWithConditionalLogic {
  id: string;
  conditionalLogic?: StepConditionalLogic | null;
}

export interface StepExecutionState {
  stepId: string;
  status: string;
  value?: unknown;
}

const YES_NO_MAP: Record<string, boolean> = {
  si: true,
  'sí': true,
  yes: true,
  true: true,
  no: false,
  false: false,
};

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const looksJson =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
    trimmed === 'true' ||
    trimmed === 'false' ||
    trimmed === 'null';
  if (!looksJson) return trimmed;

  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

function extractSelectedItems(raw: unknown): string[] | null {
  const parsed = typeof raw === 'string' ? tryParseJson(raw) : raw;
  if (Array.isArray(parsed)) {
    return parsed.map((item) => String(item).trim()).filter(Boolean);
  }
  if (parsed && typeof parsed === 'object') {
    const entries = Object.entries(parsed as Record<string, unknown>);
    if (entries.every(([, v]) => typeof v === 'boolean')) {
      return entries
        .filter(([, v]) => v === true)
        .map(([k]) => k.trim())
        .filter(Boolean);
    }
  }
  return null;
}

function normalizeScalar(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'boolean' || typeof raw === 'number') return raw;

  if (typeof raw === 'string') {
    const parsed = tryParseJson(raw);
    if (parsed === null || typeof parsed === 'boolean' || typeof parsed === 'number') {
      return parsed;
    }
    if (typeof parsed === 'string') {
      const trimmed = parsed.trim();
      if (trimmed === '') return '';
      const boolMatch = YES_NO_MAP[trimmed.toLowerCase()];
      if (boolMatch !== undefined) return boolMatch;
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) return numeric;
      return trimmed;
    }
    return parsed;
  }

  return raw;
}

function isEmptyValue(raw: unknown): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed === '') return true;
    const selected = extractSelectedItems(trimmed);
    if (selected !== null) return selected.length === 0;
    const parsed = tryParseJson(trimmed);
    return parsed === null || parsed === '';
  }
  const selected = extractSelectedItems(raw);
  if (selected !== null) return selected.length === 0;
  return false;
}

function toFiniteNumber(raw: unknown): number | null {
  const normalized = normalizeScalar(raw);
  if (typeof normalized === 'number' && Number.isFinite(normalized)) {
    return normalized;
  }
  if (typeof normalized === 'string' && normalized.trim() !== '') {
    const parsed = Number(normalized);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function valuesAreEqual(rawActual: unknown, rawExpected: unknown): boolean {
  const selected = extractSelectedItems(rawActual);
  if (selected !== null) {
    const expectedStr = String(rawExpected ?? '').trim().toLowerCase();
    return selected.length === 1 && selected[0].toLowerCase() === expectedStr;
  }

  const actual = normalizeScalar(rawActual);
  const expected = normalizeScalar(rawExpected);

  if (typeof actual === 'boolean' && typeof expected === 'boolean') {
    return actual === expected;
  }
  if (typeof actual === 'number' && typeof expected === 'number') {
    return actual === expected;
  }
  if (typeof actual === 'string' && typeof expected === 'string') {
    return actual.toLowerCase() === expected.toLowerCase();
  }
  return actual === expected;
}

/**
 * Evalúa si un paso debe mostrarse según su `conditionalLogic` y las respuestas actuales.
 * Si el paso no define `conditionalLogic` o no tiene `fieldId`, siempre es visible (`true`).
 */
export function evaluateStepVisibility(
  step: { conditionalLogic?: StepConditionalLogic | null } | null | undefined,
  responses: Record<string, unknown>
): boolean {
  const logic = step?.conditionalLogic;
  if (!logic || !logic.fieldId || !logic.operator) {
    return true;
  }

  const rawActual = responses[logic.fieldId];

  switch (logic.operator) {
    case 'is_empty':
      return isEmptyValue(rawActual);

    case 'is_not_empty':
      return !isEmptyValue(rawActual);

    case 'equals':
      return valuesAreEqual(rawActual, logic.value);

    case 'not_equals':
      return !valuesAreEqual(rawActual, logic.value);

    case 'contains': {
      const needle = String(logic.value ?? '').trim().toLowerCase();
      if (!needle) return false;
      const selected = extractSelectedItems(rawActual);
      if (selected !== null) {
        return selected.some((item) => item.toLowerCase().includes(needle));
      }
      if (rawActual === null || rawActual === undefined) return false;
      const normalized = normalizeScalar(rawActual);
      return String(normalized ?? '').toLowerCase().includes(needle);
    }

    case 'greater_than': {
      const actualNum = toFiniteNumber(rawActual);
      const expectedNum = toFiniteNumber(logic.value);
      if (actualNum === null || expectedNum === null) return false;
      return actualNum > expectedNum;
    }

    case 'less_than': {
      const actualNum = toFiniteNumber(rawActual);
      const expectedNum = toFiniteNumber(logic.value);
      if (actualNum === null || expectedNum === null) return false;
      return actualNum < expectedNum;
    }

    default:
      return true;
  }
}

/**
 * Identifica los pasos `PENDING` que deben marcarse como `SKIPPED` porque su paso fuente
 * ya fue resuelto (`COMPLETED` o `SKIPPED`) y su `conditionalLogic` evalúa a `false`.
 *
 * Itera hasta converger para propagar skips en cadena (ej. paso 1 oculta paso 2 y paso 2 oculta paso 3).
 */
export function findHiddenStepIdsToSkip(
  steps: StepWithConditionalLogic[],
  stepStates: StepExecutionState[]
): string[] {
  const statusByStepId = new Map<string, string>();
  const responses: Record<string, unknown> = {};

  for (const state of stepStates) {
    statusByStepId.set(state.stepId, state.status);
    if (state.status === 'COMPLETED') {
      responses[state.stepId] = state.value;
    }
  }

  const toSkip: string[] = [];
  let changed = true;

  while (changed) {
    changed = false;
    for (const step of steps) {
      const logic = step.conditionalLogic;
      if (!logic?.fieldId || !logic.operator) continue;

      const currentStatus = statusByStepId.get(step.id);
      if (currentStatus !== 'PENDING') continue;

      const sourceStatus = statusByStepId.get(logic.fieldId);
      if (sourceStatus !== 'COMPLETED' && sourceStatus !== 'SKIPPED') {
        continue;
      }

      const visible = evaluateStepVisibility(step, responses);
      if (!visible) {
        toSkip.push(step.id);
        statusByStepId.set(step.id, 'SKIPPED');
        changed = true;
      }
    }
  }

  return toSkip;
}
