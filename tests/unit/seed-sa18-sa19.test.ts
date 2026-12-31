import { describe, expect, it } from "vitest";
import { resolveDemoDataStatus } from "@/lib/demo/demo-status";
import { validateDemoInvariants } from "@/scripts/seed-demo-validate";
import { COMPANY_ID, USER_EMPLEADO_1 } from "@/scripts/seed-constants";

describe("SA-18 — Resolución en servidor de vigencia demo", () => {
  it("devuelve null para clientes reales o fuera de entorno demo", () => {
    expect(
      resolveDemoDataStatus({
        companyId: "00000000-0000-4000-8000-000000000099",
        latestDataDate: "2026-12-01",
        isDemoEnvironment: true,
      }),
    ).toBeNull();

    expect(
      resolveDemoDataStatus({
        companyId: COMPANY_ID,
        latestDataDate: "2026-12-01",
        isDemoEnvironment: false,
      }),
    ).toBeNull();
  });

  it("distingue fecha actual vs última actividad y sugiere período explícito cuando está vencida", () => {
    const stale = resolveDemoDataStatus({
      companyId: COMPANY_ID,
      latestDataDate: "2026-11-29",
      now: new Date("2026-12-01T18:00:00Z"),
      isDemoEnvironment: true,
    });

    expect(stale?.isStale).toBe(true);
    expect(stale?.todayBusinessDate).toBe("2026-12-01");
    expect(stale?.latestDataDate).toBe("2026-11-29");
    expect(stale?.suggestedPeriod).toEqual({
      label: "Ver período con datos (2026-11)",
      dateFrom: "2026-11-01",
      dateTo: "2026-11-30",
    });
  });
});

describe("SA-19 — Validador de invariantes demo post-seed", () => {
  const now = new Date("2026-12-01T18:00:00Z");

  it("aprueba un snapshot coherente sin violaciones", () => {
    const res = validateDemoInvariants({
      now,
      instances: [
        {
          id: "i1",
          status: "COMPLETED",
          completedAt: new Date("2026-12-01T14:00:00Z"),
          reviewStatus: "APPROVED",
          reviewComment: "Verificado y corregido.",
          hasAdverseAi: true,
        },
      ],
      assignments: [
        { id: "a1", status: "OVERDUE", isOverdue: true, assignedTo: USER_EMPLEADO_1, requiredRole: "EMPLEADO" },
      ],
      steps: [
        { id: "s1", type: "TIME", status: "COMPLETED", value: "07:30", evidenceUrl: null },
      ],
      activeAlerts: [
        { id: "al1", type: "LOW_STOCK", currentStock: 4, minLevel: 10 },
      ],
    });
    expect(res.ok).toBe(true);
    expect(res.violations).toEqual([]);
  });

  it("detecta corrupciones controladas en cada familia (cronología, estado, rol, valor, alerta, revisión)", () => {
    const res = validateDemoInvariants({
      now,
      instances: [
        {
          id: "i-future",
          status: "COMPLETED",
          completedAt: new Date("2026-12-01T22:00:00Z"),
          reviewStatus: "APPROVED",
          reviewComment: null,
          hasAdverseAi: true,
        },
      ],
      assignments: [
        { id: "a-bad", status: "OVERDUE", isOverdue: false, assignedTo: USER_EMPLEADO_1, requiredRole: "GERENTE" },
      ],
      steps: [
        { id: "s-bad", type: "TIME", status: "COMPLETED", value: "OK", evidenceUrl: "https://pulso.ejemplo/x.png" },
      ],
      activeAlerts: [
        { id: "al-bad", type: "LOW_STOCK", currentStock: 12, minLevel: 10 },
      ],
    });

    expect(res.ok).toBe(false);
    const families = new Set(res.violations.map((v) => v.family));
    expect(families).toEqual(
      new Set(["CHRONOLOGY", "REVIEW_INTEGRITY", "ASSIGNMENT_STATE", "ROLE_COVERAGE", "STEP_VALUE", "INVENTORY_ALERT"]),
    );
  });
});
