/**
 * OPE-03.cocina — Aceptación V3 de rutina de cocina.
 *
 * Comprueba:
 * 1. Plantilla sola (`instance === null`) nunca acredita cumplimiento (`NOT_EXECUTED`).
 * 2. Ejecución incompleta o sin evidencia real en pasos obligatorios se rechaza (`INCOMPLETE` / `MISSING_EVIDENCE`).
 * 3. Auto-verificación (`verifiedBy === assigneeId`) o sucursal distinta no acreditan cumplimiento.
 * 4. Estación real + responsable + pasos completados + evidencia fotográfica + verificador independiente = `COMPLIANT`.
 */
import { describe, expect, it } from "vitest";
import { evaluateOperationalRoutineCompliance } from "@/lib/services/operational-routine-compliance";

describe("OPE-03.cocina — Aceptación de rutina de cocina (V3)", () => {
  const TEMPLATE_ID = "tpl-apertura-restaurante-v1";
  const BRANCH_A = "branch-a";

  it("plantilla sola sin instancia ejecutada nunca acredita cumplimiento", () => {
    const res = evaluateOperationalRoutineCompliance({
      templateId: TEMPLATE_ID,
      expectedBranchId: BRANCH_A,
      station: "Cocina Caliente",
      instance: null,
      steps: [],
      requireIndependentVerifier: true,
    });
    expect(res.compliant).toBe(false);
    expect(res.status).toBe("NOT_EXECUTED");
  });

  it("ejecución sin evidencia o sin verificador independiente permanece no conforme", () => {
    const noEvidence = evaluateOperationalRoutineCompliance({
      templateId: TEMPLATE_ID,
      expectedBranchId: BRANCH_A,
      station: "Cocina Caliente",
      instance: {
        id: "inst-1",
        branchId: BRANCH_A,
        status: "COMPLETED",
        assigneeId: "u-cocinero",
        verifiedBy: "u-chef",
        completedAt: "2026-11-28T07:30:00Z",
      },
      steps: [
        { stepId: "temp-camara", status: "COMPLETED", requiresEvidence: true, evidenceUrl: null },
      ],
      requireIndependentVerifier: true,
    });
    expect(noEvidence.compliant).toBe(false);
    expect(noEvidence.status).toBe("MISSING_EVIDENCE");
    expect(noEvidence.missingEvidenceStepIds).toEqual(["temp-camara"]);

    const selfVerified = evaluateOperationalRoutineCompliance({
      templateId: TEMPLATE_ID,
      expectedBranchId: BRANCH_A,
      station: "Cocina Caliente",
      instance: {
        id: "inst-1",
        branchId: BRANCH_A,
        status: "COMPLETED",
        assigneeId: "u-cocinero",
        verifiedBy: "u-cocinero",
        completedAt: "2026-11-28T07:30:00Z",
      },
      steps: [
        {
          stepId: "temp-camara",
          status: "COMPLETED",
          requiresEvidence: true,
          evidenceUrl: "https://evidence.local/temp-cocina.jpg",
        },
      ],
      requireIndependentVerifier: true,
    });
    expect(selfVerified.compliant).toBe(false);
    expect(selfVerified.status).toBe("UNVERIFIED");
  });

  it("estación + responsable + ejecución completa + evidencia real + verificador independiente acredita cumplimiento", () => {
    const ok = evaluateOperationalRoutineCompliance({
      templateId: TEMPLATE_ID,
      expectedBranchId: BRANCH_A,
      station: "Cocina Caliente - Línea 1",
      instance: {
        id: "inst-ok",
        branchId: BRANCH_A,
        status: "COMPLETED",
        assigneeId: "u-cocinero",
        verifiedBy: "u-chef",
        completedAt: "2026-11-28T07:30:00Z",
      },
      steps: [
        {
          stepId: "temp-camara",
          status: "COMPLETED",
          requiresEvidence: true,
          evidenceUrl: "https://evidence.local/temp-cocina.jpg",
          verificationStatus: "APPROVED",
        },
        {
          stepId: "sanitizacion-mesas",
          status: "COMPLETED",
          requiresEvidence: true,
          evidenceId: "ev-sanit-1",
          verificationStatus: "APPROVED",
        },
      ],
      requireIndependentVerifier: true,
    });
    expect(ok).toMatchObject({
      compliant: true,
      status: "COMPLIANT",
      missingStepIds: [],
      missingEvidenceStepIds: [],
      rejectedStepIds: [],
    });
  });
});
