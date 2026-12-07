import { describe, expect, it } from "vitest";
import { buildBranchPnLByCostCenter } from "@/lib/services/pnl-cost-center-service";
import { netPnLView } from "@/lib/services/pnl-net-view";
import type { BranchPnL } from "@/lib/services/pnl-types";

describe("Service Orders in Operational P&L and Cost Centers", () => {
  it("reconciles operatingExpenses + serviceOrders + pettyCash by cost center with zero discrepancy", () => {
    const branchPnl = {
      branchId: "b-1",
      branchName: "Condesa",
      sales: { cents: 1_000_000, percentOfSales: 100, source: "MEASURED", coveragePercent: 100, note: "" },
      foodCost: { cents: 200_000, percentOfSales: 20, source: "MEASURED", coveragePercent: 100, note: "" },
      waste: { cents: 0, percentOfSales: 0, source: "MEASURED", coveragePercent: 100, note: "" },
      labor: { cents: 150_000, percentOfSales: 15, source: "MEASURED", coveragePercent: 100, note: "" },
      operatingExpenses: { cents: 120_000, percentOfSales: 12, source: "MEASURED", coveragePercent: 100, note: "" },
      serviceOrders: { cents: 45_000, percentOfSales: 4.5, source: "MEASURED", coveragePercent: 100, note: "" },
      pettyCash: { cents: 15_000, percentOfSales: 1.5, source: "MEASURED", coveragePercent: 100, note: "" },
      commissions: { cents: 10_000, percentOfSales: 1, source: "MEASURED", coveragePercent: 100, note: "" },
      operatingProfit: { cents: 460_000, percentOfSales: 46, source: "MEASURED", coveragePercent: 100, note: "" },
      weakestLine: "MEASURED",
      salesBase: {
        kind: "NET_MEASURED",
        baseCents: 1_000_000,
        grossCents: 1_160_000,
        taxCents: 160_000,
        cutsWithTax: 30,
        cutsCount: 30,
        note: "",
      },
    } satisfies BranchPnL;

    const ccMap = new Map([
      ["cc-renta", { id: "cc-renta", code: "CC-RENTA", name: "Renta" }],
      ["cc-mant", { id: "cc-mant", code: "CC-MANT", name: "Mantenimiento" }],
    ]);

    const report = buildBranchPnLByCostCenter({
      branchPnl,
      expenses: [{ branchId: "b-1", costCenterId: "cc-renta", amountCents: 120_000 }],
      serviceOrders: [
        { branchId: "b-1", costCenterId: "cc-mant", amountCents: 35_000 },
        { branchId: "b-1", costCenterId: null, amountCents: 10_000 },
      ],
      pettyCash: [{ branchId: "b-1", costCenterId: null, amountCents: 15_000 }],
      costCentersById: ccMap,
    });

    expect(report.reconcilesWithBranch).toBe(true);
    expect(report.discrepancyCents).toBe(0);
    expect(report.attributedOperatingExpensesCents).toBe(120_000);
    expect(report.attributedServiceOrdersCents).toBe(45_000);
    expect(report.attributedPettyCashCents).toBe(15_000);

    const mant = report.costCenters.find((c) => c.code === "CC-MANT");
    expect(mant).toMatchObject({ serviceOrdersCents: 35_000, totalAttributedCents: 35_000, serviceOrdersCount: 1 });
    expect(report.unassigned).toMatchObject({ serviceOrdersCents: 10_000, pettyCashCents: 15_000, totalAttributedCents: 25_000 });

    const net = netPnLView(branchPnl);
    expect(net.serviceOrders?.cents).toBe(45_000);
    expect(net.serviceOrders?.percentOfSales).toBe(4.5);
  });
});
