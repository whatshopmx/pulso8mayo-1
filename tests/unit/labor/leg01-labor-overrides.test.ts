import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ResolvedLaborRule } from "@/lib/services/labor-rules-resolver";

const requireTenantMock = vi.fn();
const requireAuthMock = vi.fn();
const getTenantOperatingConfigMock = vi.fn();
const upsertTenantOperatingConfigMock = vi.fn();
const resolveLaborLawRulesMock = vi.fn();
const dbInsertValuesMock = vi.fn();

const LAW_2026: ResolvedLaborRule = {
  source: "law-table",
  effectiveFrom: new Date("2026-05-01T00:00:00Z"),
  effectiveTo: new Date("2026-12-31T00:00:00Z"),
  maxWeeklyHours: 48,
  maxDoubleOvertimeHours: 9,
  maxTripleOvertimeHours: 3,
  maxDailySumHours: 12,
  maxExtraHoursPerDay: 3,
  maxExtraDaysPerWeek: 3,
  minRestBetweenShiftsHours: 12,
  aguinaldoDaysMxn: 15,
  umaDailyMxn: 117.31,
  minimumWageMxn: 315.04,
  sourceDofUrl: "https://www.dof.gob.mx/nota_detalle.php?codigo=5786537&fecha=01/05/2026",
  sourcePublishedOn: new Date("2026-05-01T00:00:00Z"),
  legalNote: "DOF 1-may-2026",
};

vi.mock("@/lib/tenant-context", () => ({
  requireTenant: () => requireTenantMock(),
  requireAuth: () => requireAuthMock(),
}));
vi.mock("@/lib/api/with-auth", () => ({ requireTenantAuth: async () => ({
  tenantId: (await requireTenantMock()).id, user: (await requireAuthMock()).user,
}) }));

vi.mock("@/lib/services/tenant-config-service", () => ({
  invalidateTenantOperatingConfig: vi.fn(),
  getTenantOperatingConfig: (...args: unknown[]) => getTenantOperatingConfigMock(...args),
  upsertTenantOperatingConfig: (...args: unknown[]) => upsertTenantOperatingConfigMock(...args),
}));

vi.mock("@/lib/services/labor-rules-resolver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/labor-rules-resolver")>();
  return {
    ...actual,
    resolveLaborLawRules: (...args: unknown[]) => resolveLaborLawRulesMock(...args),
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    transaction: async (run: (tx: unknown) => Promise<unknown>) => {
      const { db } = await import("@/lib/db");
      return run(db);
    },
    execute: async () => undefined,
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ courtesyWasteMonthlyCapCents: null }],
        }),
      }),
    }),
    insert: () => ({
      values: (rows: unknown) => {
        dbInsertValuesMock(rows);
        return Promise.resolve();
      },
    }),
  },
}));

import { GET, PUT } from "@/app/api/company/operating-config/route";
import { diferenciasDeConfig } from "@/lib/company/config-change-log";

describe("LEG-01 — lectura de ley por vigencia y overrides laborales en operating-config", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireTenantMock.mockResolvedValue({ id: "comp-1" });
    requireAuthMock.mockResolvedValue({ user: { id: "admin-1", role: "ADMIN" } });
    resolveLaborLawRulesMock.mockResolvedValue(LAW_2026);
    getTenantOperatingConfigMock.mockResolvedValue({
      companyId: "comp-1",
      laborOverrides: null,
    });
    upsertTenantOperatingConfigMock.mockImplementation(
      async (_companyId: string, patch: Record<string, unknown>) => ({
        companyId: "comp-1",
        ...patch,
      }),
    );
  });

  it("GET entrega la ley vigente de solo lectura con fuente DOF y la regla efectiva fusionada", async () => {
    getTenantOperatingConfigMock.mockResolvedValue({
      companyId: "comp-1",
      laborOverrides: { maxWeeklyHours: 40, maxExtraHoursPerDay: 2 },
    });

    const res = await GET(
      new NextRequest("http://localhost:3000/api/company/operating-config?date=2026-06-15"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.data.laborLaw.maxWeeklyHours).toBe(48);
    expect(body.data.laborLaw.sourceDofUrl).toContain("dof.gob.mx");
    expect(body.data.effectiveLaborRule.maxWeeklyHours).toBe(40);
    expect(body.data.effectiveLaborRule.maxExtraHoursPerDay).toBe(2);
    expect(body.data.effectiveLaborRule.maxDoubleOvertimeHours).toBe(9);
  });

  it("PUT rechaza server-side (400) cualquier override más laxo que la LFT y no guarda", async () => {
    const res = await PUT(
      new NextRequest("http://localhost:3000/api/company/operating-config", {
        method: "PUT",
        body: JSON.stringify({
          reason: "Prueba explícita de política laboral",
          laborOverrides: { maxWeeklyHours: 54, maxExtraHoursPerDay: 4 },
        }),
      }),
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    const errorMsg = typeof body.error === "string" ? body.error : body.error?.message;
    expect(errorMsg).toContain("maxWeeklyHours");
    expect(errorMsg).toContain("maxExtraHoursPerDay");
    expect(upsertTenantOperatingConfigMock).not.toHaveBeenCalled();
  });

  it("PUT guarda un override más restrictivo, lo audita en config_change_logs y devuelve la regla efectiva", async () => {
    const res = await PUT(
      new NextRequest("http://localhost:3000/api/company/operating-config", {
        method: "PUT",
        body: JSON.stringify({
          reason: "Prueba explícita de política laboral",
          laborOverrides: { maxWeeklyHours: 40, maxDoubleOvertimeHours: 6 },
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(upsertTenantOperatingConfigMock).toHaveBeenCalledWith(
      "comp-1",
      expect.objectContaining({
        laborOverrides: { maxWeeklyHours: 40, maxDoubleOvertimeHours: 6 },
      }),
      expect.objectContaining({ executor: expect.anything() }),
    );
    expect(body.data.effectiveLaborRule.maxWeeklyHours).toBe(40);
    expect(body.data.effectiveLaborRule.maxDoubleOvertimeHours).toBe(6);
    expect(dbInsertValuesMock).toHaveBeenCalledTimes(1);
    const logged = dbInsertValuesMock.mock.calls[0][0] as Array<{ fieldName: string }>;
    expect(logged.some((row) => row.fieldName === "laborOverrides")).toBe(true);
  });

  it("PUT rechaza con 403 a roles sin settings:update", async () => {
    requireAuthMock.mockResolvedValue({ user: { id: "emp-1", role: "EMPLEADO" } });
    const res = await PUT(
      new NextRequest("http://localhost:3000/api/company/operating-config", {
        method: "PUT",
        body: JSON.stringify({ laborOverrides: { maxWeeklyHours: 40 } }),
      }),
    );
    expect(res.status).toBe(403);
    expect(upsertTenantOperatingConfigMock).not.toHaveBeenCalled();
  });

  it("diferenciasDeConfig no genera falso cambio cuando laborOverrides tiene el mismo contenido JSON", () => {
    const diff = diferenciasDeConfig(
      { laborOverrides: { maxWeeklyHours: 40 } },
      { laborOverrides: { maxWeeklyHours: 40 } },
    );
    expect(diff).toEqual([]);
  });
});
