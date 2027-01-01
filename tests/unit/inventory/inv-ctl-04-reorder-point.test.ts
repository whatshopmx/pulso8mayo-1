import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const queue: Array<unknown[]> = [];
  return {
    queue,
    parReport: {
      branchId: "branch-1",
      belowParCount: 0,
      rows: [] as Array<Record<string, unknown>>,
    },
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    select: () => {
      const rows = mocks.queue.shift() ?? [];
      const chain: Record<string, unknown> = {};
      const resolve = () => Promise.resolve(rows);
      chain.from = vi.fn().mockReturnValue(chain);
      chain.innerJoin = vi.fn().mockReturnValue(chain);
      chain.leftJoin = vi.fn().mockReturnValue(chain);
      chain.where = vi.fn().mockReturnValue(chain);
      chain.groupBy = vi.fn().mockReturnValue(chain);
      chain.then = (
        onFulfilled: (value: unknown) => unknown,
        onRejected?: (error: unknown) => unknown,
      ) => resolve().then(onFulfilled, onRejected);
      return chain;
    },
  },
}));

vi.mock("@/lib/services/inventory-reports-service", () => ({
  InventoryReportsService: {
    getParLevelReport: vi.fn(async () => mocks.parReport),
  },
}));

import {
  computeReorderPoint,
  computeSafetyStock,
} from "@/lib/inventory/reorder-point";
import {
  computeNetSuggestedQty,
  SuggestedOrderService,
} from "@/lib/services/suggested-order-service";

describe("INV-CTL-04: motor de punto de reorden", () => {
  beforeEach(() => {
    mocks.queue.length = 0;
    mocks.parReport.rows = [];
  });

  it("computeSafetyStock incluye días cero y escala con sqrt(leadTime)", () => {
    // [10,0,10,0] -> media 5, desviación poblacional 5, z=1.65, lead=1 -> 8.25
    expect(
      computeSafetyStock({ dailyUsage: [10, 0, 10, 0], leadTimeDays: 1 }),
    ).toBe(8.25);
    expect(
      computeSafetyStock({ dailyUsage: [10, 0, 10, 0], leadTimeDays: 4 }),
    ).toBe(16.5);
  });

  it("computeSafetyStock devuelve 0 sin lead time o sin demanda", () => {
    expect(computeSafetyStock({ dailyUsage: [10, 10], leadTimeDays: 0 })).toBe(0);
    expect(computeSafetyStock({ dailyUsage: [0, 0, 0], leadTimeDays: 3 })).toBe(0);
    expect(computeSafetyStock({ dailyUsage: [], leadTimeDays: 3 })).toBe(0);
  });

  it("computeReorderPoint aplica la fórmula y redondea a 4 decimales", () => {
    expect(
      computeReorderPoint({ avgDailyUsage: 10, leadTimeDays: 3, safetyStockQty: 5 }),
    ).toBe(35);
    expect(
      computeReorderPoint({ avgDailyUsage: 1 / 3, leadTimeDays: 1, safetyStockQty: 0 }),
    ).toBe(0.3333);
  });

  it("computeNetSuggestedQty dispara sólo si stock efectivo <= reorderPoint", () => {
    expect(
      computeNetSuggestedQty({
        parLevel: 60,
        reorderPoint: 30,
        maxLevel: 60,
        currentStock: 30,
        inTransitPoQty: 0,
        inTransitTransferQty: 0,
      }),
    ).toBe(30);
    expect(
      computeNetSuggestedQty({
        parLevel: 60,
        reorderPoint: 30,
        maxLevel: 60,
        currentStock: 30.01,
        inTransitPoQty: 0,
        inTransitTransferQty: 0,
      }),
    ).toBe(0);
  });

  it("SuggestedOrderService usa el reorderPoint real, expone safetyStock y descuenta tránsito", async () => {
    mocks.parReport.rows = [
      {
        itemId: "item-down",
        itemName: "Pollo",
        sku: "POL",
        unit: "KG",
        currentStock: 2,
        minLevel: 1,
        maxLevel: 20,
        parLevel: 10,
        avgWeeklyUsage: 70,
        avgDailyDemand: 10,
        safetyStockQty: 4,
        reorderPoint: 14,
        suggestedOrderQty: 8,
        status: "BELOW_PAR",
        configSource: "BRANCH",
      },
      {
        itemId: "item-above-rop",
        itemName: "Queso",
        sku: "QSO",
        unit: "KG",
        currentStock: 15,
        minLevel: 1,
        maxLevel: 40,
        parLevel: 30,
        avgWeeklyUsage: 70,
        avgDailyDemand: 10,
        safetyStockQty: 4,
        reorderPoint: 14,
        suggestedOrderQty: 15,
        status: "BELOW_PAR",
        configSource: "BRANCH",
      },
    ];
    // 1: pending PO for item-down = 4; 2: transit transfers = 0
    mocks.queue.push([{ itemId: "item-down", pendingQty: "4" }], []);
    // 3: catalog (no supplier); 4: preferred supplier
    mocks.queue.push(
      [{ id: "item-down", leadTimeDays: 2, supplierId: null, supplierName: null, lastCost: 1000 }],
      [],
    );

    const suggestions = await SuggestedOrderService.calculate("company-1", "branch-1");

    expect(suggestions).toHaveLength(1);
    const s = suggestions[0];
    // effective stock = 2 + 4 = 6 <= ROP 14; target = max(maxLevel 20, 14) = 20 -> 14
    expect(s.itemId).toBe("item-down");
    expect(s.reorderPoint).toBe(14);
    expect(s.safetyStockQty).toBe(4);
    expect(s.avgDailyConsumption).toBe(10);
    expect(s.suggestedQty).toBe(14);
    // item-above-rop: effective 15 > ROP 14 -> no suggestion despite below par/max
    expect(suggestions.find((x) => x.itemId === "item-above-rop")).toBeUndefined();
  });
});
