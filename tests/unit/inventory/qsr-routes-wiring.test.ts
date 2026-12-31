import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";
import { listBranchParConfigs } from "@/lib/services/branch-par-config-service";
import { ReportsService } from "@/lib/services/reports-service";
import { GET as getSuggestedOrders } from "@/app/api/inventory/suggested-orders/route";
import { GET as getVarianceReport } from "@/app/api/inventory/reports/variance/route";

vi.mock("@/lib/auth", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/branch-scope", () => ({
  enforceBranchScope: vi.fn((_r: unknown, _u: unknown, reqBranch: string | null) => reqBranch),
  assertBranchOfCompany: vi.fn(async () => undefined),
}));
vi.mock("@/lib/services/suggested-order-service", () => ({
  SuggestedOrderService: { calculate: vi.fn() },
}));
vi.mock("@/lib/services/branch-par-config-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/branch-par-config-service")>();
  return { ...actual, listBranchParConfigs: vi.fn() };
});
vi.mock("@/lib/services/reports-service", () => ({
  ReportsService: { getVarianceReport: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: () => ({
        where: () => ({
          limit: async () => [{ totalCents: 10_000_000 }],
        }),
      }),
    })),
  },
}));

describe("QSR Routes Wiring — suggested-orders (parByDay) & reports/variance (INVENTORY_DIFF)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getSession).mockResolvedValue({
      user: { id: "u-1", companyId: "comp-1", branchId: "branch-1", role: "GERENTE" },
    } as never);
    vi.mocked(enforceBranchScope).mockReturnValue("branch-1");
    vi.mocked(assertBranchOfCompany).mockResolvedValue(undefined);
  });

  it("GET /api/inventory/suggested-orders aplica parByDay del targetDay pedido (viernes > martes)", async () => {
    vi.mocked(SuggestedOrderService.calculate).mockResolvedValue([
      { itemId: "item-pollo", itemName: "Pollo", currentStock: 12, suggestedQty: 8 } as never,
    ]);
    vi.mocked(listBranchParConfigs).mockResolvedValue([
      {
        id: "cfg-1",
        companyId: "comp-1",
        branchId: "branch-1",
        itemId: "item-pollo",
        minLevel: 10,
        maxLevel: 40,
        parLevel: 20,
        parByDay: { tue: 18, fri: 36 },
        leadTimeDays: 1,
        updatedBy: "u-1",
        updatedAt: new Date(),
      },
    ]);

    const resFri = await getSuggestedOrders(
      new NextRequest("http://localhost/api/inventory/suggested-orders?branchId=branch-1&targetDay=fri"),
    );
    expect(resFri.status).toBe(200);
    const bodyFri = await resFri.json();
    expect(bodyFri.targetDay).toBe("fri");
    expect(bodyFri.suggestions[0].effectiveParLevel).toBe(36);
    expect(bodyFri.suggestions[0].suggestedQty).toBe(24); // 36 - 12

    const resTue = await getSuggestedOrders(
      new NextRequest("http://localhost/api/inventory/suggested-orders?branchId=branch-1&targetDay=tue"),
    );
    const bodyTue = await resTue.json();
    expect(bodyTue.suggestions[0].suggestedQty).toBe(6); // 18 - 12
  });

  it("GET /api/inventory/reports/variance incluye bloque inventoryDiff con severidad QSR 1%-2%", async () => {
    vi.mocked(ReportsService.getVarianceReport).mockResolvedValue({
      items: [
        {
          itemId: "ribeye",
          itemName: "Rib Eye",
          unit: "kg",
          unitCostCents: 45_000,
          openingQty: 10,
          purchasesQty: 30,
          transfersInQty: 0,
          transfersOutQty: 0,
          closingQty: 5,
          theoreticalQty: 29,
        },
      ],
    } as never);

    const res = await getVarianceReport(
      new NextRequest("http://localhost/api/inventory/reports/variance?branchId=branch-1&startDate=2026-12-01&endDate=2026-12-07"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.inventoryDiff.totalVarianceCents).toBe(270_000);
    expect(body.inventoryDiff.totalVariancePctOfSales).toBe(2.7);
    expect(body.inventoryDiff.overallSeverity).toBe("CRITICAL");
    expect(body.thresholds.warningPct).toBe(1.0);
    expect(body.thresholds.criticalPct).toBe(2.0);
  });
});
