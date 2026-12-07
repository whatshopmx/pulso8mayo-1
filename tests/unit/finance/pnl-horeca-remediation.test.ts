import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockSelect,
  mockGetFoodCostByBranch,
  mockGetLaborCostByBranch,
  mockGetCommissionsByBranch,
  mockGetVatRatePercent,
  mockGetLaborBurden,
} = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockGetFoodCostByBranch: vi.fn(),
  mockGetLaborCostByBranch: vi.fn(),
  mockGetCommissionsByBranch: vi.fn(),
  mockGetVatRatePercent: vi.fn(),
  mockGetLaborBurden: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: mockSelect,
  },
}));

vi.mock("@/lib/services/food-cost-service", () => ({
  getFoodCostByBranch: mockGetFoodCostByBranch,
}));

vi.mock("@/lib/services/labor-cost-service", () => ({
  getLaborCostByBranch: mockGetLaborCostByBranch,
}));

vi.mock("@/lib/services/commission-service", () => ({
  getCommissionsByBranch: mockGetCommissionsByBranch,
}));

vi.mock("@/lib/services/sales-base", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/sales-base")>(
    "@/lib/services/sales-base",
  );
  return {
    ...actual,
    getVatRatePercent: mockGetVatRatePercent,
  };
});

vi.mock("@/lib/services/labor-burden", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/labor-burden")>(
    "@/lib/services/labor-burden",
  );
  return {
    ...actual,
    getLaborBurden: mockGetLaborBurden,
  };
});

import { getPnLReport } from "@/lib/services/pnl-service";

function chainWhere(result: unknown[]) {
  return {
    from: () => ({
      where: () => Promise.resolve(result),
    }),
  };
}

function chainGroupBy(result: unknown[]) {
  return {
    from: () => ({
      where: () => ({
        groupBy: () => Promise.resolve(result),
      }),
    }),
  };
}

function chainJoinGroupBy(result: unknown[]) {
  return {
    from: () => ({
      innerJoin: () => ({
        where: () => ({
          groupBy: () => Promise.resolve(result),
        }),
      }),
    }),
  };
}

describe("getPnLReport — carga patronal y gastos corporativos (Fase 1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetVatRatePercent.mockResolvedValue(16);
    mockGetFoodCostByBranch.mockResolvedValue([
      {
        branchId: "branch-1",
        foodCostCents: 300_000,
        wasteCents: 10_000,
        source: "CONSUMPTION",
        costingMethod: "AVERAGE_COST",
        usedCostFallback: false,
        coveragePercent: 100,
        note: "Consumo medido",
      },
    ]);
    mockGetLaborCostByBranch.mockResolvedValue([
      {
        branchId: "branch-1",
        baseCostCents: 200_000,
        overtimeCostCents: 0,
        totalCostCents: 200_000,
        headcount: 5,
        source: "MEASURED",
        coveragePercent: 100,
        note: "Asistencia medida.",
      },
    ]);
    mockGetCommissionsByBranch.mockResolvedValue([
      {
        branchId: "branch-1",
        totalCommissionCents: 20_000,
        reportedCommissionCents: 20_000,
        reconciledCommissionCents: 20_000,
        estimatedCommissionCents: 0,
        discrepancyCents: 0,
        source: "MEASURED",
        amountSource: "RECONCILED",
        reconciliationStatus: "CONFIRMED",
        amountSourceLabel: "Conciliado",
        reconciliationStatusLabel: "Confirmado",
        documentedZero: false,
        coveragePercent: 100,
        note: "Comisiones conciliadas",
        channels: [],
      },
    ]);
  });

  function setupDbQueries(expenseRows: Array<{ branchId: string | null; totalExp: number; expenseCount: number }>) {
    mockSelect
      .mockReturnValueOnce(chainWhere([{ id: "branch-1", name: "Polanco" }]))
      .mockReturnValueOnce(
        chainGroupBy([
          {
            branchId: "branch-1",
            totalSales: 1_160_000,
            taxSum: 160_000,
            cutsWithTax: 30,
            cutsCount: 30,
            daysCovered: 30,
          },
        ]),
      )
      .mockReturnValueOnce(chainGroupBy(expenseRows))
      .mockReturnValueOnce(chainJoinGroupBy([]))
      .mockReturnValueOnce(chainJoinGroupBy([]));
  }

  it("aplica carga patronal + ISN a la nómina del P&L cuando está configurada y separa gastos corporativos", async () => {
    mockGetLaborBurden.mockResolvedValue({
      factorPercent: 28,
      stateTaxPercent: 4,
      totalPercent: 32,
      nota: "Incluye 28% de carga patronal + 4% ISN.",
    });

    setupDbQueries([
      { branchId: "branch-1", totalExp: 100_000, expenseCount: 2 },
      { branchId: null, totalExp: 75_000, expenseCount: 3 },
    ]);

    const report = await getPnLReport("company-1", "2026-11-01", "2026-11-30");

    expect(report.branches).toHaveLength(1);
    const branch = report.branches[0];
    // 200_000 * 1.32 = 264_000
    expect(branch.labor.cents).toBe(264_000);
    expect(branch.laborBurden).toEqual({
      grossCents: 200_000,
      burdenCents: 64_000,
      factorPercent: 28,
      stateTaxPercent: 4,
      totalPercent: 32,
      applied: true,
      note: "Incluye 28% de carga patronal + 4% ISN.",
    });
    // Base neta 1_000_000 - (300k + 10k + 264k + 100k + 20k) = 306_000
    expect(branch.operatingProfit.cents).toBe(306_000);

    // Gastos corporativos (branchId = null) no ensucian la sucursal pero sí salen en report.corporate
    expect(branch.operatingExpenses.cents).toBe(100_000);
    expect(report.corporate).toEqual({
      operatingExpensesCents: 75_000,
      expenseCount: 3,
      note: "3 gasto(s) corporativo(s) sin sucursal asignada imputado(s) al período.",
    });
  });

  it("conserva nómina bruta con marca applied=false cuando no hay factor de carga patronal", async () => {
    mockGetLaborBurden.mockResolvedValue({
      factorPercent: null,
      stateTaxPercent: null,
      totalPercent: null,
      nota: "Cifra BRUTA: sólo sueldos y horas.",
    });

    setupDbQueries([{ branchId: "branch-1", totalExp: 100_000, expenseCount: 2 }]);

    const report = await getPnLReport("company-1", "2026-11-01", "2026-11-30");
    const branch = report.branches[0];

    expect(branch.labor.cents).toBe(200_000);
    expect(branch.laborBurden?.applied).toBe(false);
    expect(branch.laborBurden?.burdenCents).toBe(0);
    expect(branch.operatingProfit.cents).toBe(370_000);
    expect(report.corporate).toBeNull();
  });
});
