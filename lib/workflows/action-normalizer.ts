/**
 * Normalizador canónico dual para acciones de reglas lógicas y pasos de workflow.
 *
 * Las plantillas JSON legadas guardan acciones como strings (`"BLOCK"`, `"NOTIFY"`,
 * `"SEND_HOME"`, `"GENERATE_NOM035_ACTION_PLAN"`), mientras que el Builder UI las
 * guarda como objetos `{ type: "BLOCK_WORKFLOW_COMPLETION", ... }` o
 * `{ type: "SEND_NOTIFICATION", target: "GERENTE, OWNER", channel: "email", message: "..." }`.
 *
 * Módulo puro: sin dependencias de base de datos ni efectos secundarios.
 */

export interface NormalizedAction {
  /** Tipo canónico consumido por IncidentEngine, StepActionRunner y catálogo de seguimiento. */
  type: string;
  /** Tipo original normalizado a mayúsculas antes de resolver alias. */
  rawType: string;
  message?: string;
  target?: string[];
  channel?: string;
  delay?: number;
  priority?: string;
  assignTo?: string;
  item?: string;
  quantity?: number;
  complianceServiceType?: string;
  equipmentId?: string;
}

const ACTION_TYPE_ALIASES: Record<string, string> = {
  BLOCK_WORKFLOW_COMPLETION: 'BLOCK',
  SEND_NOTIFICATION: 'NOTIFY',
  NOTIFY_SUPERVISOR: 'NOTIFY',
  SEND_HOME: 'SEND_HOME_PROTOCOL',
  CREATE_REMEDIATION_PLAN: 'GENERATE_ACTION_PLAN',
  GENERATE_NOM035_ACTION_PLAN: 'GENERATE_ACTION_PLAN',
};

const DEFAULT_TARGETS_BY_RAW_TYPE: Record<string, string[]> = {
  NOTIFY_SUPERVISOR: ['SUPERVISOR'],
};

/**
 * Convierte un destino declarado como string separado por comas o string[]
 * en una lista limpia de roles/destinatarios.
 */
export function normalizeTargetList(rawTarget: unknown): string[] | undefined {
  if (Array.isArray(rawTarget)) {
    const items = rawTarget
      .flatMap((entry) => (typeof entry === 'string' ? entry.split(',') : []))
      .map((entry) => entry.trim())
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }

  if (typeof rawTarget === 'string') {
    const items = rawTarget
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    return items.length > 0 ? items : undefined;
  }

  return undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

export function normalizeActionType(rawType: string): string {
  const cleaned = rawType.trim().toUpperCase();
  return ACTION_TYPE_ALIASES[cleaned] ?? cleaned;
}

export function normalizeAction(raw: unknown): NormalizedAction | null {
  if (typeof raw === 'string') {
    const rawType = raw.trim().toUpperCase();
    if (!rawType) return null;
    const type = normalizeActionType(rawType);
    const defaultTarget = DEFAULT_TARGETS_BY_RAW_TYPE[rawType];
    return {
      type,
      rawType,
      ...(defaultTarget ? { target: [...defaultTarget] } : {}),
    };
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const rawTypeValue = asNonEmptyString(record.type);
  if (!rawTypeValue) return null;

  const rawType = rawTypeValue.toUpperCase();
  const type = normalizeActionType(rawType);

  const target =
    normalizeTargetList(record.target) ??
    normalizeTargetList(record.notifyRoles) ??
    (DEFAULT_TARGETS_BY_RAW_TYPE[rawType]
      ? [...DEFAULT_TARGETS_BY_RAW_TYPE[rawType]]
      : undefined);

  const normalized: NormalizedAction = { type, rawType };

  const message = asNonEmptyString(record.message);
  if (message !== undefined) normalized.message = message;

  if (target !== undefined) normalized.target = target;

  const channel = asNonEmptyString(record.channel)?.toLowerCase();
  if (channel !== undefined) normalized.channel = channel;

  const delay = asFiniteNumber(record.delay);
  if (delay !== undefined) normalized.delay = delay;

  const priority = asNonEmptyString(record.priority)?.toUpperCase();
  if (priority !== undefined) normalized.priority = priority;

  const assignTo = asNonEmptyString(record.assignTo);
  if (assignTo !== undefined) normalized.assignTo = assignTo;

  const item = asNonEmptyString(record.item);
  if (item !== undefined) normalized.item = item;

  const quantity = asFiniteNumber(record.quantity);
  if (quantity !== undefined) normalized.quantity = quantity;

  const complianceServiceType = asNonEmptyString(record.complianceServiceType);
  if (complianceServiceType !== undefined) {
    normalized.complianceServiceType = complianceServiceType;
  }

  const equipmentId = asNonEmptyString(record.equipmentId);
  if (equipmentId !== undefined) normalized.equipmentId = equipmentId;

  return normalized;
}

export function normalizeActions(rawActions: unknown): NormalizedAction[] {
  if (!Array.isArray(rawActions)) return [];
  const result: NormalizedAction[] = [];
  for (const entry of rawActions) {
    const normalized = normalizeAction(entry);
    if (normalized) result.push(normalized);
  }
  return result;
}
