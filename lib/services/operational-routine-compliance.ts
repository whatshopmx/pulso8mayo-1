/**
 * OPE-03 (cocina / salón / gerente) — Evaluación estricta de cumplimiento real
 * de rutinas operativas.
 *
 * Garantías:
 * 1. Una plantilla sin instancia ejecutada (`instance === null`) NUNCA acredita
 *    cumplimiento (`status: "NOT_EXECUTED"`, `compliant: false`).
 * 2. Requiere estación (`station`), responsable (`assigneeId`), alcance de
 *    sucursal coincidente, ejecución completada sin pasos pendientes/rechazados
 *    y evidencia real en los pasos que la exigen.
 * 3. Cuando `requireIndependentVerifier` es true, exige verificador distinto
 *    del ejecutor (`verifiedBy !== assigneeId`).
 */

export type RoutineComplianceStatus =
  | "NOT_EXECUTED"
  | "INCOMPLETE"
  | "MISSING_EVIDENCE"
  | "REJECTED"
  | "UNVERIFIED"
  | "SCOPE_MISMATCH"
  | "COMPLIANT";

export interface RoutineStepRecord {
  stepId: string;
  status: string;
  requiresEvidence?: boolean;
  evidenceUrl?: string | null;
  evidenceId?: string | null;
  verificationStatus?: "APPROVED" | "REJECTED" | "PENDING" | null;
}

export interface RoutineComplianceResult {
  compliant: boolean;
  status: RoutineComplianceStatus;
  missingStepIds: string[];
  missingEvidenceStepIds: string[];
  rejectedStepIds: string[];
  reasons: string[];
}

export function evaluateOperationalRoutineCompliance(params: {
  templateId: string;
  expectedBranchId: string;
  station?: string | null;
  instance: {
    id: string;
    branchId: string;
    status: string;
    assigneeId?: string | null;
    verifiedBy?: string | null;
    completedAt?: Date | string | null;
  } | null;
  steps: RoutineStepRecord[];
  requireIndependentVerifier?: boolean;
}): RoutineComplianceResult {
  // Regla central: plantilla sola no acredita cumplimiento.
  if (!params.instance) {
    return {
      compliant: false,
      status: "NOT_EXECUTED",
      missingStepIds: [],
      missingEvidenceStepIds: [],
      rejectedStepIds: [],
      reasons: [
        `La plantilla ${params.templateId} no cuenta con una ejecución real registrada; una plantilla sola no acredita cumplimiento.`,
      ],
    };
  }

  const reasons: string[] = [];

  if (params.instance.branchId !== params.expectedBranchId) {
    return {
      compliant: false,
      status: "SCOPE_MISMATCH",
      missingStepIds: [],
      missingEvidenceStepIds: [],
      rejectedStepIds: [],
      reasons: [
        `La ejecución pertenece a otra sucursal (${params.instance.branchId} ≠ ${params.expectedBranchId}).`,
      ],
    };
  }

  if (!params.station?.trim()) {
    reasons.push("Falta declarar la estación/área operativa.");
  }
  if (!params.instance.assigneeId?.trim()) {
    reasons.push("Falta responsable asignado a la ejecución.");
  }

  const rejectedStepIds = params.steps
    .filter((s) => s.verificationStatus === "REJECTED" || s.status === "REJECTED")
    .map((s) => s.stepId);

  if (rejectedStepIds.length > 0) {
    return {
      compliant: false,
      status: "REJECTED",
      missingStepIds: [],
      missingEvidenceStepIds: [],
      rejectedStepIds,
      reasons: [`Hay ${rejectedStepIds.length} paso(s) rechazado(s) sin corregir.`],
    };
  }

  const missingStepIds = params.steps
    .filter((s) => s.status !== "COMPLETED")
    .map((s) => s.stepId);

  if (
    params.instance.status !== "COMPLETED" ||
    !params.instance.completedAt ||
    missingStepIds.length > 0 ||
    params.steps.length === 0
  ) {
    return {
      compliant: false,
      status: "INCOMPLETE",
      missingStepIds,
      missingEvidenceStepIds: [],
      rejectedStepIds: [],
      reasons: [
        ...reasons,
        "La ejecución está incompleta o tiene pasos pendientes; no puede marcarse como cumplida.",
      ],
    };
  }

  const missingEvidenceStepIds = params.steps
    .filter((s) => s.requiresEvidence && !(s.evidenceUrl?.trim() || s.evidenceId?.trim()))
    .map((s) => s.stepId);

  if (missingEvidenceStepIds.length > 0) {
    return {
      compliant: false,
      status: "MISSING_EVIDENCE",
      missingStepIds: [],
      missingEvidenceStepIds,
      rejectedStepIds: [],
      reasons: [
        ...reasons,
        `Falta evidencia real en ${missingEvidenceStepIds.length} paso(s) obligatorio(s).`,
      ],
    };
  }

  if (params.requireIndependentVerifier) {
    const verifier = params.instance.verifiedBy?.trim();
    if (!verifier || verifier === params.instance.assigneeId) {
      return {
        compliant: false,
        status: "UNVERIFIED",
        missingStepIds: [],
        missingEvidenceStepIds: [],
        rejectedStepIds: [],
        reasons: [
          ...reasons,
          "Falta verificación independiente (el verificador debe existir y ser distinto del responsable).",
        ],
      };
    }
  }

  if (reasons.length > 0) {
    return {
      compliant: false,
      status: "INCOMPLETE",
      missingStepIds: [],
      missingEvidenceStepIds: [],
      rejectedStepIds: [],
      reasons,
    };
  }

  return {
    compliant: true,
    status: "COMPLIANT",
    missingStepIds: [],
    missingEvidenceStepIds: [],
    rejectedStepIds: [],
    reasons: [],
  };
}
