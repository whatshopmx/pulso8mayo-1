import { USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3 } from "./seed-constants";

export interface DemoInvariantViolation {
  family: "CHRONOLOGY" | "ASSIGNMENT_STATE" | "STEP_VALUE" | "ROLE_COVERAGE" | "INVENTORY_ALERT" | "REVIEW_INTEGRITY";
  entityId: string;
  expected: string;
  observed: string;
}

export interface DemoValidationSnapshot {
  now: Date;
  instances: Array<{
    id: string;
    status: string;
    completedAt: Date | null;
    reviewStatus: string | null;
    reviewComment: string | null;
    hasAdverseAi: boolean;
  }>;
  assignments: Array<{
    id: string;
    status: string;
    isOverdue: boolean;
    assignedTo: string | null;
    requiredRole?: string | null;
  }>;
  steps: Array<{
    id: string;
    type: string;
    status: string;
    value: unknown;
    evidenceUrl: string | null;
  }>;
  activeAlerts: Array<{
    id: string;
    type: string;
    currentStock: number;
    minLevel: number;
  }>;
}

export interface DemoValidationResult {
  ok: boolean;
  violations: DemoInvariantViolation[];
}

const EMPLOYEE_IDS = new Set([USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3]);
const MANAGEMENT_ROLES = new Set(["SUPERVISOR", "GERENTE", "ADMIN", "SUPER_ADMIN"]);

/**
 * SA-19 (AUD-02, AUD-05–AUD-10, AUD-13): Validador de sólo lectura de
 * invariantes demo post-seed. Cualquier violación impide anunciar un seed
 * completo.
 */
export function validateDemoInvariants(snapshot: DemoValidationSnapshot): DemoValidationResult {
  const violations: DemoInvariantViolation[] = [];
  const nowMs = snapshot.now.getTime();

  for (const inst of snapshot.instances) {
    if (inst.status === "COMPLETED" && inst.completedAt && inst.completedAt.getTime() > nowMs) {
      violations.push({
        family: "CHRONOLOGY",
        entityId: inst.id,
        expected: `completedAt <= ${snapshot.now.toISOString()}`,
        observed: inst.completedAt.toISOString(),
      });
    }
    if (inst.hasAdverseAi && inst.reviewStatus === "APPROVED" && !(inst.reviewComment?.trim())) {
      violations.push({
        family: "REVIEW_INTEGRITY",
        entityId: inst.id,
        expected: "reviewComment auditable para aprobación con hallazgo IA adverso",
        observed: "reviewComment vacío",
      });
    }
  }

  for (const assign of snapshot.assignments) {
    if (assign.status === "OVERDUE" && !assign.isOverdue) {
      violations.push({
        family: "ASSIGNMENT_STATE",
        entityId: assign.id,
        expected: "isOverdue=true cuando status=OVERDUE",
        observed: "isOverdue=false",
      });
    }
    if (assign.status === "COMPLETED" && assign.isOverdue) {
      violations.push({
        family: "ASSIGNMENT_STATE",
        entityId: assign.id,
        expected: "isOverdue=false para asignaciones COMPLETED",
        observed: "isOverdue=true",
      });
    }
    if (
      assign.requiredRole &&
      MANAGEMENT_ROLES.has(assign.requiredRole.toUpperCase()) &&
      assign.assignedTo &&
      EMPLOYEE_IDS.has(assign.assignedTo)
    ) {
      violations.push({
        family: "ROLE_COVERAGE",
        entityId: assign.id,
        expected: `responsable con rol ${assign.requiredRole} o relevo autorizado`,
        observed: `EMPLEADO (${assign.assignedTo})`,
      });
    }
  }

  for (const step of snapshot.steps) {
    if (step.status !== "COMPLETED") continue;
    const rawVal = typeof step.value === "string" ? step.value : "";
    if (rawVal === "OK" && (step.type === "TIME" || step.type === "DATE" || step.type === "NUMBER")) {
      violations.push({
        family: "STEP_VALUE",
        entityId: step.id,
        expected: `valor tipado válido para ${step.type}`,
        observed: `"OK"`,
      });
    }
    if ((rawVal && rawVal.includes("pulso.ejemplo")) || (step.evidenceUrl && step.evidenceUrl.includes("pulso.ejemplo"))) {
      violations.push({
        family: "STEP_VALUE",
        entityId: step.id,
        expected: "asset local /demo-evidence/...",
        observed: rawVal || String(step.evidenceUrl),
      });
    }
  }

  for (const alert of snapshot.activeAlerts) {
    if (alert.type === "OUT_OF_STOCK" && alert.currentStock > 0) {
      violations.push({
        family: "INVENTORY_ALERT",
        entityId: alert.id,
        expected: "currentStock=0 para OUT_OF_STOCK",
        observed: `currentStock=${alert.currentStock}`,
      });
    }
    if (alert.type === "LOW_STOCK" && alert.currentStock >= alert.minLevel) {
      violations.push({
        family: "INVENTORY_ALERT",
        entityId: alert.id,
        expected: `currentStock < minLevel (${alert.minLevel})`,
        observed: `currentStock=${alert.currentStock}`,
      });
    }
  }

  return { ok: violations.length === 0, violations };
}
