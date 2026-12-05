import { describe, it, expect, vi, beforeEach } from "vitest";
import { InventoryReportsService } from "@/lib/services/inventory-reports-service";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
  branches,
  salesEntries,
  recipes,
  recipeItems,
  inventoryItems,
  unitConversions,
} from "@/lib/db/schema";

vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: vi.fn(),
  withBranchContext: vi.fn(),
}));

describe("INV-REM-06: COGS aplica conversión de unidades y rendimiento (yieldPercent)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calcula COGS exacto cuando la receta usa gramos (G) sobre un insumo en KG con rendimiento 80%", async () => {
    const fakeTx = {
      select: vi.fn().mockImplementation((fields?: Record<string, unknown>) => {
        let targetTable: unknown = null;
        const resolveRows = () => {
          if (targetTable === branches) return [{ id: "branch-1" }];
          if (targetTable === salesEntries) {
            return [
              {
                recipeId: "recipe-1",
                quantitySold: "10.00",
                revenue: 150000, // $1,500.00
                revenueComplete: true,
              },
            ];
          }
          if (targetTable === recipes) {
            if (fields && "name" in fields) {
              return [{ id: "recipe-1", name: "Pollo a la plancha" }];
            }
            return [{ id: "recipe-1", baseYield: "1.00", unit: "PORTION" }];
          }
          if (targetTable === recipeItems) {
            return [
              {
                recipeId: "recipe-1",
                itemId: "item-pollo",
                quantity: "200.0000", // 200 G por porción
                unit: "G",
                isSubRecipe: false,
                yieldPercent: 100,
              },
            ];
          }
          if (targetTable === inventoryItems) {
            return [
              {
                id: "item-pollo",
                unit: "KG",
                yieldPercent: 80, // 200g / 0.8 = 250g = 0.25 kg
                averageCost: 20000, // $200.00 / kg
                lastCost: 20000,
                standardCost: 20000,
              },
            ];
          }
          if (targetTable === unitConversions) {
            return [];
          }
          return [];
        };

        const chain: Record<string, unknown> = {};
        chain.from = vi.fn().mockImplementation((table: unknown) => {
          targetTable = table;
          return chain;
        });
        chain.where = vi.fn().mockImplementation(() => Promise.resolve(resolveRows()));
        return chain;
      }),
    };

    vi.mocked(withCompanyContext).mockImplementation(async (_ctx, fn) => fn(fakeTx as never));

    const report = await InventoryReportsService.getCogsReport(
      "company-1",
      "branch-1",
      new Date("2026-11-01"),
      new Date("2026-11-30"),
    );

    // 10 porciones * 0.25 kg * $200/kg = $500.00 (50000 centavos)
    expect(report.cogsCents).toBe(50000);
    expect(report.revenueCents).toBe(150000);
    expect(report.foodCostPercent).toBe(33.33);
  });
});
