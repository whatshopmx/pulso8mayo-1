import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSelect } = vi.hoisted(() => ({
  mockSelect: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: mockSelect,
  },
}));

vi.mock("@/lib/services/accounting/inventory-contract", () => ({
  isInventoryValuationEnabled: () => false,
}));

vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: vi.fn(),
}));

import { getFoodCostByBranch } from "@/lib/services/food-cost-service";

function chainWhereLimit(result: unknown[]) {
  return {
    from: () => ({
      where: () => ({
        limit: () => Promise.resolve(result),
      }),
    }),
  };
}

function chainWhere(result: unknown[]) {
  return {
    from: () => ({
      where: () => Promise.resolve(result),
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

describe("Task 10: getFoodCostByBranch usa INVENTORY_DIFF desde inventoryPeriodSnapshots", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("usa INVENTORY_DIFF cuando no hay USAGE diario pero existe snapshot activo de conteo físico", async () => {
    mockSelect
      .mockReturnValueOnce(chainWhere([{ id: "b-1", costingMethod: null }]))
      .mockReturnValueOnce(chainWhere([{ costingMethod: "AVERAGE_COST" }]))
      .mockReturnValueOnce(chainJoinGroupBy([]))
      .mockReturnValueOnce(
        chainWhere([
          {
            branchId: "b-1",
            usageCostCents: 0,
            wasteCostCents: 25_000,
            adjustmentCostCents: -40_000,
            receivingCostCents: 400_000,
            varianceCostCents: 0,
            usedCostFallback: false,
            periodStart: "2026-11-01",
            periodEnd: "2026-11-30",
          },
        ]),
      );

    const rows = await getFoodCostByBranch("comp-1", "2026-11-01", "2026-11-30");
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("INVENTORY_DIFF");
    expect(rows[0].foodCostCents).toBe(360_000); // 400k compras - 40k ajuste inventario final
    expect(rows[0].wasteCents).toBe(25_000);
    expect(rows[0].coveragePercent).toBe(100);
  });
});
