import { describe, expect, it } from "vitest";
import {
  buildWasteEventSubjectId,
  buildWastePeriodSubjectId,
  evaluatePeriodWasteThreshold,
  evaluateWasteEventThreshold,
  resolveWasteExceptionOwnerId,
  validateWasteExceptionClosure,
} from "@/lib/services/waste-exception-rules";

describe("EXC-04.merma — Reglas puras de umbral, versionado, owner y cierre con evidencia", () => {
  it("evalúa umbral versionado sobre snapshot INV-04 y asigna severidad high/critical", () => {
    const below = evaluatePeriodWasteThreshold({
      snapshotId: "snap-1",
      snapshotVersion: 1,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      wastePercentBps: 250,
      wasteCostCents: 10000,
      thresholdPercentBps: 300,
      ruleVersion: 2,
    });
    expect(below.exceeded).toBe(false);

    const high = evaluatePeriodWasteThreshold({
      snapshotId: "snap-1",
      snapshotVersion: 1,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      wastePercentBps: 450,
      wasteCostCents: 45000,
      thresholdPercentBps: 300,
      ruleVersion: 2,
    });
    expect(high.exceeded).toBe(true);
    expect(high.severity).toBe("high");
    expect(high.ruleSnapshot).toMatchObject({
      ruleCode: "WASTE_PERIOD_THRESHOLD_EXCEEDED",
      ruleVersion: 2,
      snapshotId: "snap-1",
      snapshotVersion: 1,
      thresholdPercentBps: 300,
      observedWastePercentBps: 450,
    });

    const critical = evaluatePeriodWasteThreshold({
      snapshotId: "snap-1",
      snapshotVersion: 2,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-15",
      wastePercentBps: 909,
      wasteCostCents: 20000,
      thresholdPercentBps: 300,
      ruleVersion: 2,
    });
    expect(critical.severity).toBe("critical");
  });

  it("excluye consumo interno STAFF/COURTESY y dispara por monto o yieldFlagged", () => {
    expect(
      evaluateWasteEventThreshold({
        wasteId: "w-staff",
        reason: "STAFF",
        totalLossCents: 200000,
      }).exceeded,
    ).toBe(false);

    expect(
      evaluateWasteEventThreshold({
        wasteId: "w-yield",
        reason: "PREPARATION",
        totalLossCents: 10000,
        yieldFlagged: true,
        ruleVersion: 3,
      }),
    ).toMatchObject({
      exceeded: true,
      severity: "high",
      ruleSnapshot: {
        ruleCode: "WASTE_YIELD_FLAGGED",
        ruleVersion: 3,
        wasteId: "w-yield",
        yieldFlagged: true,
      },
    });
  });

  it("resuelve owner determinista distinto de quien registró y exige evidencia al cerrar", () => {
    const owner = resolveWasteExceptionOwnerId(
      [
        { id: "u-rec", role: "GERENTE", branchId: "b1", active: true },
        { id: "u-mgr", role: "GERENTE", branchId: "b1", active: true },
        { id: "u-adm", role: "ADMIN", branchId: null, active: true },
      ],
      { branchId: "b1", branchManagerId: "u-mgr", recordedBy: "u-rec" },
    );
    expect(owner).toBe("u-mgr");

    expect(buildWastePeriodSubjectId("b1", "2026-11-01", "2026-11-15")).toBe(
      "period:b1:2026-11-01:2026-11-15",
    );
    expect(buildWasteEventSubjectId("w1")).toBe("waste:w1");

    expect(validateWasteExceptionClosure({ evidenceId: "", reason: "Revisado" })).toMatchObject({
      ok: false,
      statusCode: 409,
    });
    expect(validateWasteExceptionClosure({ evidenceId: "ev-1", reason: "ok" })).toMatchObject({
      ok: false,
      statusCode: 400,
    });
    expect(
      validateWasteExceptionClosure({ evidenceId: "ev-1", reason: "Merma verificada con foto de cámara fría" }),
    ).toEqual({
      ok: true,
      evidenceId: "ev-1",
      reason: "Merma verificada con foto de cámara fría",
    });
  });
});
