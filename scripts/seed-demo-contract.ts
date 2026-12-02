import { localDateString } from '@/lib/workflows/today';
import { BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA } from './seed-constants';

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
