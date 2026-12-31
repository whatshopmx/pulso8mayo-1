import { localDateString } from '@/lib/workflows/today';
import {
  BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA,
  USER_ADMIN, USER_GERENTE, USER_SUPERVISOR,
  USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3,
} from './seed-constants';

export const DEMO_SCENARIO_VERSION = '2026-12-02.1';
export const DEMO_TIME_ZONE = 'America/Mexico_City';

/** Store the instant as a string: Object.freeze(Date) still allows setTime(). */
export function createDemoContext(now: Date | string = new Date()) {
  const instant = new Date(now instanceof Date ? now.getTime() : now);
  if (!Number.isFinite(instant.getTime())) throw new Error('Reloj demo inválido');
  return Object.freeze({ now: instant.toISOString(), timeZone: DEMO_TIME_ZONE,
    businessDate: localDateString(instant, DEMO_TIME_ZONE), version: DEMO_SCENARIO_VERSION });
}
export type DemoContext = ReturnType<typeof createDemoContext>;

/** One process-wide instant for this seed run; never changes the product clock. */
export const DEMO_CONTEXT = createDemoContext(process.env.DEMO_SEED_NOW || new Date());

/**
 * Convierte una fecha civil `YYYY-MM-DD` y hora `HH:MM` en `America/Mexico_City`
 * (UTC-6 permanente desde 2022) a un `Date` UTC determinista, independiente de
 * la zona horaria del proceso donde corre el seed.
 */
export function cdmxTimestamp(businessDate: string, timeHHMM: string): Date {
  const [hStr = "0", mStr = "0"] = timeHHMM.split(":");
  const hh = String(Number(hStr)).padStart(2, "0");
  const mm = String(Number(mStr)).padStart(2, "0");
  const dt = new Date(`${businessDate}T${hh}:${mm}:00-06:00`);
  if (!Number.isFinite(dt.getTime())) {
    throw new Error(`Fecha/hora CDMX inválida: ${businessDate} ${timeHHMM}`);
  }
  return dt;
}

/** Desplaza una fecha civil `YYYY-MM-DD` en días enteros sin deriva de TZ. */
export function cdmxDateOffset(businessDate: string, deltaDays: number): string {
  const base = new Date(`${businessDate}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

/** Día de la semana (0 = domingo .. 6 = sábado) de una fecha civil `YYYY-MM-DD`. */
export function cdmxDayOfWeek(businessDate: string): number {
  return new Date(`${businessDate}T12:00:00Z`).getUTCDay();
}

/**
 * Calcula si una sesión de turno del día actual puede existir a `ctx.now` en CDMX.
 * - Antes del `startTime`: sin check-in (turno planificado futuro).
 * - Entre `startTime` y `endTime`: sesión `IN_PROGRESS` con minutos reales transcurridos.
 * - Después de `endTime`: sesión `COMPLETED` cerrada en `endTime` (nunca en el futuro).
 */
export function resolveTodayShiftSession(
  businessDate: string,
  startTime: string,
  endTime: string,
  ctx: DemoContext = DEMO_CONTEXT,
): { status: "IN_PROGRESS" | "COMPLETED"; checkInTime: Date; endedAt: Date | null; totalWorkMinutes: number } | null {
  const nowMs = new Date(ctx.now).getTime();
  const startAt = cdmxTimestamp(businessDate, startTime);
  if (startAt.getTime() > nowMs) return null;

  const [sh] = startTime.split(":").map(Number);
  const [eh] = endTime.split(":").map(Number);
  const endDate = eh <= sh ? cdmxDateOffset(businessDate, 1) : businessDate;
  const endAt = cdmxTimestamp(endDate, endTime);

  if (nowMs >= endAt.getTime()) {
    const totalWorkMinutes = Math.max(1, Math.round((endAt.getTime() - startAt.getTime()) / 60000));
    return { status: "COMPLETED", checkInTime: startAt, endedAt: endAt, totalWorkMinutes };
  }

  const totalWorkMinutes = Math.max(1, Math.round((nowMs - startAt.getTime()) / 60000));
  return { status: "IN_PROGRESS", checkInTime: startAt, endedAt: null, totalWorkMinutes };
}

export type DemoCoverageStatus = "DIRECT" | "HIGHER_ROLE_RELIEF" | "CORPORATE_RELIEF" | "UNCOVERED";

export interface DemoAssigneeResolution {
  assigneeId: string | null;
  coverageStatus: DemoCoverageStatus;
  reason?: string;
}

/**
 * SA-14 (AUD-06): Resuelve el responsable de un schedule ROLE respetando rol y
 * sucursal con las 8 cuentas demo. Nunca encubre un schedule de GERENTE o
 * SUPERVISOR asignándoselo a un EMPLEADO (Pedro/Luisa/etc.).
 */
export function resolveDemoScheduleAssignee(
  requiredRole: string,
  branchId: string,
): DemoAssigneeResolution {
  const role = requiredRole.toUpperCase();

  if (role === "EMPLEADO") {
    if (branchId === BRANCH_CONDESA) return { assigneeId: USER_EMPLEADO_1, coverageStatus: "DIRECT" };
    if (branchId === BRANCH_POLANCO) return { assigneeId: USER_EMPLEADO_2, coverageStatus: "DIRECT" };
    if (branchId === BRANCH_ROMA) return { assigneeId: USER_EMPLEADO_3, coverageStatus: "DIRECT" };
    return { assigneeId: null, coverageStatus: "UNCOVERED", reason: "Sin operador asignado en la sucursal." };
  }

  if (role === "SUPERVISOR") {
    if (branchId === BRANCH_POLANCO) return { assigneeId: USER_SUPERVISOR, coverageStatus: "DIRECT" };
    if (branchId === BRANCH_CONDESA) {
      return {
        assigneeId: USER_GERENTE,
        coverageStatus: "HIGHER_ROLE_RELIEF",
        reason: "Relevo autorizado de gerencia local por falta de supervisor en Condesa.",
      };
    }
    if (branchId === BRANCH_ROMA) {
      return {
        assigneeId: USER_ADMIN,
        coverageStatus: "CORPORATE_RELIEF",
        reason: "Relevo corporativo documentado por falta de supervisor local en Roma.",
      };
    }
    return { assigneeId: null, coverageStatus: "UNCOVERED", reason: "Sin supervisor elegible en la sucursal." };
  }

  if (role === "GERENTE") {
    if (branchId === BRANCH_CONDESA) return { assigneeId: USER_GERENTE, coverageStatus: "DIRECT" };
    if (branchId === BRANCH_POLANCO || branchId === BRANCH_ROMA) {
      return {
        assigneeId: USER_ADMIN,
        coverageStatus: "CORPORATE_RELIEF",
        reason: "Relevo corporativo documentado por falta de gerente local en sucursal.",
      };
    }
    return { assigneeId: null, coverageStatus: "UNCOVERED", reason: "Sin gerente elegible en la sucursal." };
  }

  if (role === "ADMIN" || role === "SUPER_ADMIN") {
    return { assigneeId: USER_ADMIN, coverageStatus: "DIRECT" };
  }

  return { assigneeId: null, coverageStatus: "UNCOVERED", reason: `Sin cobertura para rol ${role}.` };
}

export const DEMO_SCENARIOS = Object.freeze([
  Object.freeze({ id: 'condesa-healthy', branchId: BRANCH_CONDESA, operatorRole: 'EMPLEADO', reviewerRole: 'GERENTE',
    expectedOutcome: 'HEALTHY', narrative: 'Operación documentada dentro de rango, sin excepción activa.',
    facts: Object.freeze(['opening-approved', 'temperature-in-range', 'stock-sufficient']) }),
  Object.freeze({ id: 'polanco-review', branchId: BRANCH_POLANCO, operatorRole: 'EMPLEADO', reviewerRole: 'SUPERVISOR',
    expectedOutcome: 'PENDING_REVIEW', narrative: 'Desviación identificada, con evidencia y revisión aún pendiente.',
    facts: Object.freeze(['temperature-deviation', 'review-pending', 'stock-low']) }),
  Object.freeze({ id: 'roma-corrected', branchId: BRANCH_ROMA, operatorRole: 'EMPLEADO', reviewerRole: 'ADMIN',
    expectedOutcome: 'CORRECTED', narrative: 'Desviación histórica corregida y revisión cerrada; conservar la trazabilidad.',
    facts: Object.freeze(['deviation-recorded', 'corrective-action', 'review-closed']) }),
]);
