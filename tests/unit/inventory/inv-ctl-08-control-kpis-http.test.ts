import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-gerente",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    } as { id: string; role: string; branchId: string | null },
  },
  getControlKpis: vi.fn(),
  assertBranchOfCompany: vi.fn(),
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

vi.mock("@/lib/db", () => ({ db: {} }));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return { ...actual, assertBranchOfCompany: mocks.assertBranchOfCompany };
});

vi.mock("@/lib/services/inventory-kpi-service", () => ({
  InventoryKpiService: { getControlKpis: mocks.getControlKpis },
}));

import { ApiError } from "@/lib/api/error";
import { GET as getControlKpis } from "@/app/api/inventory/reports/control-kpis/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";

function makeReport(overrides: Record<string, unknown> = {}) {
  return {
    companyId: mocks.auth.tenantId,
    branchId: BRANCH_A,
    period: { start: "2027-01-01", end: "2027-01-30", days: 30 },
    purchasesCents: 100_000,
    trueWasteLossCents: 5_000,
    cogsCents: 1_000_000,
    averageInventoryValueCents: 250_000,
    valuationDays: 30,
    wasteToPurchasesBps: 500,
    inventoryTurnover: 4,
    daysOnHand: 7.5,
    missingData: [],
    ...overrides,
  };
}

function get(query = "") {
  return getControlKpis(
    new NextRequest(`http://localhost/api/inventory/reports/control-kpis${query}`, {
      method: "GET",
    }),
  );
}

describe("INV-CTL-08: GET /api/inventory/reports/control-kpis", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = "11111111-1111-4111-8111-111111111111";
    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.getControlKpis.mockResolvedValue(makeReport());
  });

  it("devuelve los KPIs de la sucursal del gerente para el periodo pedido", async () => {
    const res = await get(`?startDate=2027-01-01&endDate=2027-01-30`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { report: Record<string, unknown> } };
    expect(body.data.report).toMatchObject({
      branchId: BRANCH_A,
      wasteToPurchasesBps: 500,
      inventoryTurnover: 4,
      daysOnHand: 7.5,
      missingData: [],
    });
    expect(mocks.assertBranchOfCompany).toHaveBeenCalledWith(mocks.auth.tenantId, BRANCH_A);
    expect(mocks.getControlKpis).toHaveBeenCalledWith({
      companyId: mocks.auth.tenantId,
      branchId: BRANCH_A,
      startDate: "2027-01-01",
      endDate: "2027-01-30",
    });
  });

  it("gerente no puede consultar una sucursal ajena (403)", async () => {
    const res = await get(`?branchId=${BRANCH_B}&startDate=2027-01-01&endDate=2027-01-30`);
    expect(res.status).toBe(403);
    expect(mocks.getControlKpis).not.toHaveBeenCalled();
  });

  it("admin sin branchId recibe 400 para elegir sucursal", async () => {
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    const res = await get(`?startDate=2027-01-01&endDate=2027-01-30`);
    expect(res.status).toBe(400);
    expect(mocks.getControlKpis).not.toHaveBeenCalled();
  });

  it("admin puede consultar cualquier sucursal de su empresa", async () => {
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    const res = await get(`?branchId=${BRANCH_B}&startDate=2027-01-01&endDate=2027-01-30`);
    expect(res.status).toBe(200);
    expect(mocks.getControlKpis).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: BRANCH_B }),
    );
  });

  it("sucursal de otra empresa responde 404", async () => {
    mocks.assertBranchOfCompany.mockRejectedValue(ApiError.badRequest("Sucursal ajena"));
    const res = await get(`?startDate=2027-01-01&endDate=2027-01-30`);
    expect(res.status).toBe(404);
    expect(mocks.getControlKpis).not.toHaveBeenCalled();
  });

  it("fechas inválidas o invertidas responden 400", async () => {
    expect((await get(`?startDate=2027-02-30&endDate=2027-03-01`)).status).toBe(400);
    expect((await get(`?startDate=2027-02-01&endDate=2027-01-01`)).status).toBe(400);
    expect((await get(`?startDate=not-a-date`)).status).toBe(400);
    expect(mocks.getControlKpis).not.toHaveBeenCalled();
  });

  it("devuelve estados faltantes explícitos sin inventarlos en la ruta", async () => {
    mocks.getControlKpis.mockResolvedValue(
      makeReport({
        purchasesCents: 0,
        wasteToPurchasesBps: null,
        cogsCents: 0,
        averageInventoryValueCents: null,
        valuationDays: 0,
        inventoryTurnover: null,
        daysOnHand: null,
        missingData: ["NO_VALUATION_HISTORY", "NO_COGS", "NO_PURCHASES"],
      }),
    );
    const res = await get(`?startDate=2027-01-01&endDate=2027-01-30`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { report: { missingData: string[]; wasteToPurchasesBps: null } };
    };
    expect(body.data.report.missingData).toEqual([
      "NO_VALUATION_HISTORY",
      "NO_COGS",
      "NO_PURCHASES",
    ]);
    expect(body.data.report.wasteToPurchasesBps).toBeNull();
  });
});
