/**
 * OPE-03.salon & OPE-03.gerente — Aceptación V3 de rutinas de salón/counter
 * y checklist del gerente.
 */
import { describe, expect, it } from "vitest";
import { evaluateOperationalRoutineCompliance } from "@/lib/services/operational-routine-compliance";

describe("OPE-03.salon — Rutina de salón / counter (V3)", () => {
  it("muestra pendientes, rechazos y evidencia ausente sin permitir cierre falso", () => {
    const rejected = evaluateOperationalRoutineCompliance({
      templateId: "tpl-salon-apertura",
      expectedBranchId: "branch-a",
      station: "Salón y Counter",
      instance: {
        id: "inst-salon-1",
        branchId: "branch-a",
        status: "COMPLETED",
        assigneeId: "u-mesero",
        verifiedBy: "u-sup",
        completedAt: "2026-11-28T09:00:00Z",
      },
      steps: [
        { stepId: "limpieza-mesas", status: "COMPLETED", requiresEvidence: true, evidenceUrl: "https://ev/mesas.jpg", verificationStatus: "REJECTED" },
        { stepId: "caja-fondo", status: "PENDING" },
      ],
      requireIndependentVerifier: true,
    });
    expect(rejected.compliant).toBe(false);
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.rejectedStepIds).toEqual(["limpieza-mesas"]);

    const missingEv = evaluateOperationalRoutineCompliance({
      templateId: "tpl-salon-apertura",
      expectedBranchId: "branch-a",
      station: "Salón y Counter",
      instance: {
        id: "inst-salon-2",
        branchId: "branch-a",
        status: "COMPLETED",
        assigneeId: "u-mesero",
        verifiedBy: "u-sup",
        completedAt: "2026-11-28T09:00:00Z",
      },
      steps: [
        { stepId: "limpieza-mesas", status: "COMPLETED", requiresEvidence: true, evidenceUrl: null },
      ],
      requireIndependentVerifier: true,
    });
    expect(missingEv.compliant).toBe(false);
    expect(missingEv.status).toBe("MISSING_EVIDENCE");
  });
});

describe("OPE-03.gerente — Checklist del gerente (V3)", () => {
  it("bloquea acreditación de otra sucursal y mantiene pendiente ejecución incompleta; acredita cuando enlaza evidencia real en su sucursal", () => {
    const wrongBranch = evaluateOperationalRoutineCompliance({
      templateId: "tpl-gerente-cierre",
      expectedBranchId: "branch-a",
      station: "Gerencia de Turno",
      instance: {
        id: "inst-ger-b",
        branchId: "branch-b",
        status: "COMPLETED",
        assigneeId: "u-ger-b",
        completedAt: "2026-11-28T22:00:00Z",
      },
      steps: [{ stepId: "corte-caja", status: "COMPLETED", requiresEvidence: true, evidenceUrl: "https://ev/corte.jpg" }],
    });
    expect(wrongBranch.compliant).toBe(false);
    expect(wrongBranch.status).toBe("SCOPE_MISMATCH");

    const incomplete = evaluateOperationalRoutineCompliance({
      templateId: "tpl-gerente-cierre",
      expectedBranchId: "branch-a",
      station: "Gerencia de Turno",
      instance: {
        id: "inst-ger-inc",
        branchId: "branch-a",
        status: "IN_PROGRESS",
        assigneeId: "u-ger-a",
        completedAt: null,
      },
      steps: [
        { stepId: "corte-caja", status: "COMPLETED", requiresEvidence: true, evidenceUrl: "https://ev/corte.jpg" },
        { stepId: "cierre-valvulas", status: "PENDING", requiresEvidence: true },
      ],
    });
    expect(incomplete.compliant).toBe(false);
    expect(incomplete.status).toBe("INCOMPLETE");
    expect(incomplete.missingStepIds).toEqual(["cierre-valvulas"]);

    const ok = evaluateOperationalRoutineCompliance({
      templateId: "tpl-gerente-cierre",
      expectedBranchId: "branch-a",
      station: "Gerencia de Turno",
      instance: {
        id: "inst-ger-ok",
        branchId: "branch-a",
        status: "COMPLETED",
        assigneeId: "u-ger-a",
        completedAt: "2026-11-28T22:00:00Z",
      },
      steps: [
        { stepId: "corte-caja", status: "COMPLETED", requiresEvidence: true, evidenceUrl: "https://ev/corte.jpg" },
        { stepId: "cierre-valvulas", status: "COMPLETED", requiresEvidence: true, evidenceId: "ev-valv-1" },
      ],
    });
    expect(ok).toMatchObject({ compliant: true, status: "COMPLIANT" });
  });
});
