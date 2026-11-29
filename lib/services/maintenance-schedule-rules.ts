/**
 * OPE-01.a / OPE-01.b — Reglas puras de programación recurrente y generación
 * durable de órdenes de mantenimiento.
 *
 * Módulo sin acceso a DB:
 * - Valida frecuencia, zona, responsable, vigencia (`effectiveFrom..effectiveUntil`)
 *   y fechas programadas.
 * - Calcula la clave determinista de ocurrencia (`scheduleId:YYYY-MM-DD`) para
 *   evitar duplicados ante caídas y reintentos.
 * - Define la regla explícita de siguiente ocurrencia (anclada a fecha programada
 *   por defecto o a fecha de cierre) respetando `effectiveUntil`.
 */

export const VALID_MAINTENANCE_FREQUENCIES = [
  "DAILY",
  "WEEKLY",
  "BIWEEKLY",
  "MONTHLY",
  "BIMONTHLY",
  "QUARTERLY",
  "SEMIANNUAL",
  "ANNUAL",
  "CUSTOM",
] as const;

export type MaintenanceFrequency = (typeof VALID_MAINTENANCE_FREQUENCIES)[number];

export const VALID_MAINTENANCE_TYPES = [
  "PREVENTIVE",
  "CORRECTIVE",
  "INSPECTION",
  "CLEANING",
  "CALIBRATION",
  "EMERGENCY",
] as const;

export type MaintenanceType = (typeof VALID_MAINTENANCE_TYPES)[number];

export type NextOccurrenceAnchor = "SCHEDULED_DATE" | "COMPLETED_DATE";

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface MaintenanceScheduleValidationInput {
  maintenanceType: string;
  frequency: string;
  customDays?: number | null;
  tasks: string[];
  zone?: string | null;
  preferredDayOfWeek?: number | null;
  preferredTimeOfDay?: string | null;
  nextScheduledDate: Date;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
  estimatedDurationMinutes?: number | null;
}

export function validateMaintenanceScheduleInput(
  input: MaintenanceScheduleValidationInput,
): { ok: true } | { ok: false; error: string } {
  if (!(VALID_MAINTENANCE_TYPES as readonly string[]).includes(input.maintenanceType)) {
    return { ok: false, error: `Tipo de mantenimiento inválido: ${input.maintenanceType}` };
  }
  if (!(VALID_MAINTENANCE_FREQUENCIES as readonly string[]).includes(input.frequency)) {
    return { ok: false, error: `Frecuencia inválida: ${input.frequency}` };
  }
  if (input.frequency === "CUSTOM") {
    if (!Number.isInteger(input.customDays) || (input.customDays ?? 0) < 1 || (input.customDays ?? 0) > 3650) {
      return { ok: false, error: "Para frecuencia CUSTOM, customDays debe ser un entero entre 1 y 3650." };
    }
  }
  if (!Array.isArray(input.tasks) || input.tasks.length === 0 || input.tasks.some((t) => !t.trim())) {
    return { ok: false, error: "Debe incluir al menos una tarea de mantenimiento no vacía." };
  }
  if (input.preferredDayOfWeek !== undefined && input.preferredDayOfWeek !== null) {
    if (!Number.isInteger(input.preferredDayOfWeek) || input.preferredDayOfWeek < 0 || input.preferredDayOfWeek > 6) {
      return { ok: false, error: "preferredDayOfWeek debe estar entre 0 (domingo) y 6 (sábado)." };
    }
  }
  if (input.preferredTimeOfDay !== undefined && input.preferredTimeOfDay !== null) {
    if (!TIME_HHMM_RE.test(input.preferredTimeOfDay)) {
      return { ok: false, error: "preferredTimeOfDay debe tener formato HH:MM (00:00..23:59)." };
    }
  }
  if (input.estimatedDurationMinutes !== undefined && input.estimatedDurationMinutes !== null) {
    if (!Number.isInteger(input.estimatedDurationMinutes) || input.estimatedDurationMinutes < 1) {
      return { ok: false, error: "estimatedDurationMinutes debe ser un entero >= 1." };
    }
  }
  if (Number.isNaN(input.nextScheduledDate.getTime())) {
    return { ok: false, error: "nextScheduledDate es inválida." };
  }
  if (input.effectiveFrom && Number.isNaN(input.effectiveFrom.getTime())) {
    return { ok: false, error: "effectiveFrom es inválida." };
  }
  if (input.effectiveUntil && Number.isNaN(input.effectiveUntil.getTime())) {
    return { ok: false, error: "effectiveUntil es inválida." };
  }
  if (input.effectiveFrom && input.effectiveUntil && input.effectiveFrom.getTime() > input.effectiveUntil.getTime()) {
    return { ok: false, error: "effectiveFrom no puede ser posterior a effectiveUntil." };
  }
  if (input.effectiveFrom && input.nextScheduledDate.getTime() < input.effectiveFrom.getTime()) {
    return { ok: false, error: "nextScheduledDate no puede ser anterior al inicio de vigencia (effectiveFrom)." };
  }
  if (input.effectiveUntil && input.nextScheduledDate.getTime() > input.effectiveUntil.getTime()) {
    return { ok: false, error: "nextScheduledDate no puede ser posterior al fin de vigencia (effectiveUntil)." };
  }
  return { ok: true };
}

/** Clave determinista de ocurrencia por programación y día UTC (`YYYY-MM-DD`). */
export function buildMaintenanceOccurrenceKey(scheduleId: string, scheduledDate: Date): string {
  const day = scheduledDate.toISOString().slice(0, 10);
  return `${scheduleId}:${day}`;
}

/** Avanza una fecha UTC de acuerdo con la frecuencia de mantenimiento. */
export function computeNextOccurrenceDate(
  baseDate: Date,
  frequency: MaintenanceFrequency,
  customDays?: number | null,
): Date {
  const next = new Date(baseDate.getTime());
  switch (frequency) {
    case "DAILY":
      next.setUTCDate(next.getUTCDate() + 1);
      return next;
    case "WEEKLY":
      next.setUTCDate(next.getUTCDate() + 7);
      return next;
    case "BIWEEKLY":
      next.setUTCDate(next.getUTCDate() + 14);
      return next;
    case "MONTHLY":
      next.setUTCMonth(next.getUTCMonth() + 1);
      return next;
    case "BIMONTHLY":
      next.setUTCMonth(next.getUTCMonth() + 2);
      return next;
    case "QUARTERLY":
      next.setUTCMonth(next.getUTCMonth() + 3);
      return next;
    case "SEMIANNUAL":
      next.setUTCMonth(next.getUTCMonth() + 6);
      return next;
    case "ANNUAL":
      next.setUTCFullYear(next.getUTCFullYear() + 1);
      return next;
    case "CUSTOM": {
      const days = Math.max(1, customDays ?? 1);
      next.setUTCDate(next.getUTCDate() + days);
      return next;
    }
  }
}

export function isScheduleDue(
  schedule: {
    isActive: boolean | null;
    nextScheduledDate: Date | null;
    effectiveFrom?: Date | null;
    effectiveUntil?: Date | null;
  },
  now: Date,
): boolean {
  if (!schedule.isActive || !schedule.nextScheduledDate) return false;
  const dueMs = schedule.nextScheduledDate.getTime();
  if (dueMs > now.getTime()) return false;
  if (schedule.effectiveFrom && dueMs < schedule.effectiveFrom.getTime()) return false;
  if (schedule.effectiveUntil && dueMs > schedule.effectiveUntil.getTime()) return false;
  return true;
}

/**
 * Regla explícita de siguiente ocurrencia tras generación o cierre:
 * - `SCHEDULED_DATE` (por defecto): evita deriva de calendario al calcular
 *   desde la fecha programada original.
 * - `COMPLETED_DATE`: calcula desde la fecha real de cierre.
 * Si la siguiente ocurrencia excede `effectiveUntil`, devuelve `{ nextDate: null, deactivate: true }`.
 */
export function resolveNextScheduledOccurrence(params: {
  scheduledDate: Date;
  completedDate?: Date | null;
  frequency: MaintenanceFrequency;
  customDays?: number | null;
  effectiveUntil?: Date | null;
  anchorMode?: NextOccurrenceAnchor;
}): { nextDate: Date | null; deactivate: boolean } {
  const anchor =
    params.anchorMode === "COMPLETED_DATE" && params.completedDate
      ? params.completedDate
      : params.scheduledDate;
  const candidate = computeNextOccurrenceDate(anchor, params.frequency, params.customDays);
  if (params.effectiveUntil && candidate.getTime() > params.effectiveUntil.getTime()) {
    return { nextDate: null, deactivate: true };
  }
  return { nextDate: candidate, deactivate: false };
}
