import { describe, expect, it, vi } from "vitest";
import { COMPANY_ID } from "@/scripts/seed-constants";
import { createDemoContext } from "@/scripts/seed-demo-contract";
import { assertDemoRefreshAllowed, runDemoRefresh } from "@/scripts/seed-demo-refresh";

describe("SA-17 (AUD-07) — Refresh demo no destructivo y seguro ante concurrencia", () => {
  it("rechaza NODE_ENV=production, empresa ajena o ejecución sin --refresh-demo", () => {
    expect(() =>
      assertDemoRefreshAllowed({ args: ["--refresh-demo"], environment: "production", companyId: COMPANY_ID }),
    ).toThrow(/production/i);

    expect(() =>
      assertDemoRefreshAllowed({ args: [], environment: "development", companyId: COMPANY_ID }),
    ).toThrow(/--refresh-demo/i);

    expect(() =>
      assertDemoRefreshAllowed({ args: ["--refresh-demo"], environment: "development", companyId: "otra-empresa" }),
    ).toThrow(/empresa demo/i);

    expect(() =>
      assertDemoRefreshAllowed({ args: ["--refresh-demo"], environment: "development", companyId: COMPANY_ID }),
    ).not.toThrow();
  });

  it("evita ejecuciones concurrentes devolviendo SKIPPED_LOCKED cuando el candado está tomado", async () => {
    const ctx = createDemoContext("2026-12-03T18:00:00Z");
    const finalize = vi.fn();

    const res = await runDemoRefresh(ctx, {
      tryAcquireLock: vi.fn(async () => false),
      releaseLock: vi.fn(async () => undefined),
      finalize,
    });

    expect(res.status).toBe("SKIPPED_LOCKED");
    expect(finalize).not.toHaveBeenCalled();
  });

  it("libera el candado tras finalizar exitosamente y propaga estado INCOMPLETE si falla", async () => {
    const ctx = createDemoContext("2026-12-03T18:00:00Z");
    const releaseLock = vi.fn(async () => undefined);

    const ok = await runDemoRefresh(ctx, {
      tryAcquireLock: vi.fn(async () => true),
      releaseLock,
      finalize: vi.fn(async () => ({
        companyId: COMPANY_ID,
        businessDate: ctx.businessDate,
        version: ctx.version,
        finalizedAt: "2026-12-03T18:00:01.000Z",
        externalEffectsSuppressed: true,
        reconciledAlerts: 3,
        reconciledAssignments: 1,
        status: "COMPLETE" as const,
      })),
    });

    expect(ok.status).toBe("COMPLETE");
    expect(releaseLock).toHaveBeenCalledTimes(1);

    const failed = await runDemoRefresh(ctx, {
      tryAcquireLock: vi.fn(async () => true),
      releaseLock,
      finalize: vi.fn(async () => ({
        companyId: COMPANY_ID,
        businessDate: ctx.businessDate,
        version: ctx.version,
        finalizedAt: "2026-12-03T18:00:01.000Z",
        externalEffectsSuppressed: true,
        reconciledAlerts: 0,
        reconciledAssignments: 0,
        status: "INCOMPLETE" as const,
        error: "fallo parcial",
      })),
    });

    expect(failed.status).toBe("INCOMPLETE");
    expect(failed.error).toBe("fallo parcial");
    expect(releaseLock).toHaveBeenCalledTimes(2);
  });
});
