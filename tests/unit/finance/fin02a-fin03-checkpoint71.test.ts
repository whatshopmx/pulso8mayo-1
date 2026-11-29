/**
 * Checkpoint 7.1 (FIN-02.a, FIN-03.a, FIN-03.b) — Pruebas V1 (reglas puras) +
 * V3 HTTP (`/api/finance/pnl/cost-centers`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  evaluateFinancialCloseReadiness,
  validateFinancialCloseReopen,
} from "@/lib/services/financial-close-contract-rules";
import { resolveExplicitCostCenter } from "@/lib/services/cost-center-imputation-rules";
import { buildBranchPnLByCostCenter } from "@/lib/services/pnl-cost-center-service";
import type { BranchPnL } from "@/lib/services/pnl-types";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-admin",
      role: "ADMIN",
      branchId: null as string | null,
    },
  },
  getPnLByCostCenter: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mocks.auth });
      } catch (err: unknown) {
        const e = err as { statusCode?: number; message?: string };
        return new Response(JSON.stringify({ error: e.message ?? "error" }), {
          status: e.statusCode ?? 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    },
}));

vi.mock("@/lib/services/pnl-cost-center-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/pnl-cost-center-service")>();
  return {
    ...actual,
    getPnLByCostCenter: mocks.getPnLByCostCenter,
  };
});

import { GET } from "@/app/api/finance/pnl/cost-centers/route";

describe("FIN-02.a — Reglas puras del contrato de cierre financiero (V1)", () => {
  it("separa bloqueos (impiden cerrar) de provisionalidad (permite cerrar como PROVISIONAL)", () => {
    const blocked = evaluateFinancialCloseReadiness({
      pendingStockCountCount: 2,
      estimatedFoodCostBranches: 1,
    });
    expect(blocked.canClose).toBe(false);
    expect(blocked.blocking).toHaveLength(1);
    expect(blocked.provisional).toHaveLength(1);

    const provisional = evaluateFinancialCloseReadiness({
      estimatedCommissionsBranches: 0,
      estimatedFoodCostBranches: 1,
      unassignedCostCenterExpenseCount: 3,
    } as never);
    expect(provisional.canClose).toBe(true);
    expect(provisional.provisionality).toBe("PROVISIONAL");

    const firm = evaluateFinancialCloseReadiness({});
    expect(firm.canClose).toBe(true);
    expect(firm.provisionality).toBe("FIRM");

    expect(validateFinancialCloseReopen({ actorRole: "GERENTE", reason: "Motivo suficientemente largo" })).toMatchObject({
      ok: false,
      statusCode: 403,
    });
    expect(validateFinancialCloseReopen({ actorRole: "ADMIN", reason: "corto" })).toMatchObject({
      ok: false,
      statusCode: 400,
    });
  });
});

describe("FIN-03.a — Imputación explícita a centro de costo (V1)", () => {
  const catalog = new Map([
    ["cc-renta", { id: "cc-renta", companyId: "co-a", code: "4101", name: "Renta", active: true }],
    ["cc-old", { id: "cc-old", companyId: "co-a", code: "4199", name: "Obsoleto", active: false }],
    ["cc-other", { id: "cc-other", companyId: "co-b", code: "4101", name: "Ajeno", active: true }],
  ]);

  it("asigna UNASSIGNED cuando es null (sin inferir), rechaza inactivos (409) y ajenos (404)", () => {
    expect(
      resolveExplicitCostCenter({ companyId: "co-a", requestedCostCenterId: null, catalogById: catalog }),
    ).toEqual({
      ok: true,
      imputation: { costCenterId: null, code: "UNASSIGNED", name: "Sin imputar", isUnassigned: true, inferred: false },
    });

    expect(
      resolveExplicitCostCenter({ companyId: "co-a", requestedCostCenterId: "cc-renta", catalogById: catalog }),
    ).toMatchObject({ ok: true, imputation: { code: "4101", isUnassigned: false, inferred: false } });

    expect(
      resolveExplicitCostCenter({ companyId: "co-a", requestedCostCenterId: "cc-old", catalogById: catalog }),
    ).toMatchObject({ ok: false, statusCode: 409 });

    expect(
      resolveExplicitCostCenter({ companyId: "co-a", requestedCostCenterId: "cc-other", catalogById: catalog }),
    ).toMatchObject({ ok: false, statusCode: 404 });
  });
});

describe("FIN-03.b — P&L por centro de costo (V1 + V3 HTTP)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    mocks.getPnLByCostCenter.mockResolvedValue({
      period: { startDate: "2026-11-01", endDate: "2026-11-30" },
      branches: [],
    });
  });

  it("cuadra exactamente centros + sin imputar con sucursal, conserva comisiones/caja chica y nunca prorratea", () => {
    const branchPnl = {
      branchId: "b-1",
      branchName: "Sucursal Centro",
      operatingExpenses: { amountCents: 185_000, source: "MEASURED", coveragePercent: 100 },
      commissions: { amountCents: 42_000, source: "ESTIMATED", coveragePercent: 100 },
    } as unknown as BranchPnL;

    const ccMap = new Map([
      ["cc-4101", { id: "cc-4101", code: "4101", name: "Renta del Local" }],
      ["cc-4103", { id: "cc-4103", code: "4103", name: "Energía Eléctrica" }],
    ]);

    const res = buildBranchPnLByCostCenter({
      branchPnl,
      expenses: [
        { branchId: "b-1", costCenterId: "cc-4101", amountCents: 100_000 },
        { branchId: "b-1", costCenterId: "cc-4103", amountCents: 50_000 },
        { branchId: "b-1", costCenterId: null, amountCents: 20_000 },
      ],
      pettyCash: [{ branchId: "b-1", costCenterId: null, amountCents: 15_000 }],
      costCentersById: ccMap,
    });

    expect(res.prorationApplied).toBe(false);
    expect(res.prorationRule).toBeNull();
    expect(res.reconcilesWithBranch).toBe(true);
    expect(res.discrepancyCents).toBe(0);
    expect(res.attributedOperatingExpensesCents).toBe(170_000);
    expect(res.attributedPettyCashCents).toBe(15_000);
    expect(res.unassigned).toMatchObject({
      code: "UNASSIGNED",
      operatingExpensesCents: 20_000,
      pettyCashCents: 15_000,
      totalAttributedCents: 35_000,
    });
    expect(res.branchPnl.commissions.amountCents).toBe(42_000);
  });

  it("GET /api/finance/pnl/cost-centers aplica RBAC (EMPLEADO -> 403) y responde 200 a ADMIN", async () => {
    const okRes = await GET(
      new NextRequest("http://localhost/api/finance/pnl/cost-centers?startDate=2026-11-01&endDate=2026-11-30"),
    );
    expect(okRes.status).toBe(200);

    mocks.auth.user = { id: "u-emp", role: "EMPLEADO", branchId: "b-1" };
    const denied = await GET(new NextRequest("http://localhost/api/finance/pnl/cost-centers"));
    expect(denied.status).toBe(403);
  });
});
