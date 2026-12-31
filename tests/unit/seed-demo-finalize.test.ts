import { describe, expect, it, vi } from "vitest";
import { createDemoContext } from "@/scripts/seed-demo-contract";
import { finalizeDemoProjections } from "@/scripts/seed-demo-finalize";

describe("SA-16 — Finalización post-hechos de proyecciones demo", () => {
  it("reconcilia alertas y asignaciones con supresión de efectos externos y devuelve COMPLETE", async () => {
    const ctx = createDemoContext("2026-12-02T18:00:00Z");
    const callOrder: string[] = [];

    const summary = await finalizeDemoProjections(ctx, {
      reconcileInventoryAlerts: vi.fn(async () => {
        expect(process.env.DEMO_SUPPRESS_EXTERNAL_EFFECTS).toBe("1");
        callOrder.push("alerts");
        return 4;
      }),
      reconcileAssignments: vi.fn(async () => {
        expect(process.env.DEMO_SUPPRESS_EXTERNAL_EFFECTS).toBe("1");
        callOrder.push("assignments");
        return 2;
      }),
    });

    expect(callOrder).toEqual(["alerts", "assignments"]);
    expect(summary.status).toBe("COMPLETE");
    expect(summary.externalEffectsSuppressed).toBe(true);
    expect(summary.reconciledAlerts).toBe(4);
    expect(summary.reconciledAssignments).toBe(2);
    expect(summary.businessDate).toBe("2026-12-02");
  });

  it("marca status INCOMPLETE con diagnóstico cuando falla una proyección", async () => {
    const ctx = createDemoContext("2026-12-02T18:00:00Z");
    const summary = await finalizeDemoProjections(ctx, {
      reconcileInventoryAlerts: vi.fn(async () => {
        throw new Error("DB timeout en alertas");
      }),
      reconcileAssignments: vi.fn(async () => 0),
    });

    expect(summary.status).toBe("INCOMPLETE");
    expect(summary.error).toContain("DB timeout en alertas");
  });
});
