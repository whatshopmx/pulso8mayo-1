import { describe, expect, it } from "vitest";
import type { WorkflowStep } from "@/lib/types/workflow";
import { buildSeedReviewOutcome, buildSeedStepResponse } from "@/scripts/seed-workflow-fixtures";
import { BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA } from "@/scripts/seed-constants";

describe("SA-13 — Fixtures semánticas de pasos de workflow y revisión coherente", () => {
  const baseCtx = {
    businessDate: "2026-12-01",
    timeHHMM: "07:30",
    instIdx: 3,
    stepIdx: 1,
    branchId: BRANCH_CONDESA,
  };

  it("genera valores reales por propósito y tipo sin placeholders 'OK' ni dominios rotos", () => {
    const empresa = buildSeedStepResponse(
      { id: "emp", type: "TEXT", title: "Empresa Fumigadora" } as unknown as WorkflowStep,
      baseCtx,
    );
    expect(String(empresa.value)).toContain("Control Integral de Plagas");
    expect(empresa.value).not.toBe("Todo en orden, sin novedades.");

    const hora = buildSeedStepResponse(
      { id: "hora", type: "TIME", title: "Hora de Aplicación" } as unknown as WorkflowStep,
      baseCtx,
    );
    expect(hora.value).toBe("07:30");

    const fecha = buildSeedStepResponse(
      { id: "fecha", type: "DATE", title: "Fecha de servicio" } as unknown as WorkflowStep,
      baseCtx,
    );
    expect(fecha.value).toBe("2026-12-01");

    const temp = buildSeedStepResponse(
      { id: "temp", type: "NUMBER", title: "Temperatura cámara fría" } as unknown as WorkflowStep,
      baseCtx,
    );
    expect(Number(temp.value)).toBeGreaterThanOrEqual(0);
    expect(Number(temp.value)).toBeLessThanOrEqual(5);

    const firma = buildSeedStepResponse(
      { id: "sig", type: "SIGNATURE", title: "Firma del responsable" } as unknown as WorkflowStep,
      baseCtx,
    );
    expect(String(firma.value)).toMatch(/^\/demo-evidence\/evidencia-\d{2}\.png$/);
    expect(String(firma.value)).not.toContain("pulso.ejemplo");
  });

  it("mantiene coherencia entre hallazgo adverso y revisión (Polanco pendiente, Roma cerrada con motivo)", () => {
    const now = new Date("2026-12-01T18:00:00Z");

    const polanco = buildSeedReviewOutcome({
      branchId: BRANCH_POLANCO,
      hasAdverseFinding: true,
      completedAt: now,
      instIdx: 7,
    });
    expect(polanco.reviewStatus).toBe("PENDING_REVIEW");
    expect(polanco.reviewedBy).toBeNull();

    const roma = buildSeedReviewOutcome({
      branchId: BRANCH_ROMA,
      hasAdverseFinding: true,
      completedAt: now,
      instIdx: 14,
    });
    expect(roma.reviewStatus).toBe("APPROVED");
    expect(roma.reviewComment).toBeTruthy();

    const condesa = buildSeedReviewOutcome({
      branchId: BRANCH_CONDESA,
      hasAdverseFinding: false,
      completedAt: now,
      instIdx: 2,
    });
    expect(condesa.reviewStatus).toBe("APPROVED");
    expect(condesa.score).toBeGreaterThanOrEqual(90);
  });
});
