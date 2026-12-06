import { describe, it, expect, vi, beforeEach } from "vitest";
import { ReportsService } from "@/lib/services/reports-service";
import { InventoryReportsService } from "@/lib/services/inventory-reports-service";
import { buildExpandedRecipeLeavesMap } from "@/lib/services/recipe-cost-engine";
import { buildSaleRecipeSnapshot } from "@/lib/services/sale-consumption-snapshot";
import { db } from "@/lib/db";
import {
  inventoryItems,
  inventoryMovements,
  recipeItems,
  recipes,
  salesEntries,
  unitConversions,
} from "@/lib/db/schema";

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    selectDistinctOn: vi.fn(),
  },
}));

describe("QSR-INV-01 (Tasks 1 & 2): precisión del Reporte de Varianza (AvT)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("buildExpandedRecipeLeavesMap convierte unidades, aplica yieldPercent y tolera ciclos", () => {
    const expanded = buildExpandedRecipeLeavesMap({
      recipes: [
        { id: "rec-burger", baseYield: "1", unit: "PORTION" },
        { id: "rec-salsa", baseYield: "1", unit: "L" },
        { id: "rec-ciclo", baseYield: "1", unit: "PORTION" },
      ],
      recipeItems: [
        // 150 g de carne con rendimiento 75% sobre insumo en KG => 0.15 / 0.75 = 0.2 KG
        { recipeId: "rec-burger", itemId: "item-carne", quantity: "150", unit: "G", isSubRecipe: false, yieldPercent: 75 },
        // 50 ml de sub-receta salsa (en L => 0.05 L)
        { recipeId: "rec-burger", itemId: "rec-salsa", quantity: "50", unit: "ML", isSubRecipe: true, yieldPercent: 100 },
        // La salsa usa 200 g de tomate por litro (insumo en KG, yield 80% => 0.25 KG/L => 0.05 * 0.25 = 0.0125 KG)
        { recipeId: "rec-salsa", itemId: "item-tomate", quantity: "200", unit: "G", isSubRecipe: false, yieldPercent: null },
        // Ciclo directo: rec-ciclo -> rec-ciclo
        { recipeId: "rec-ciclo", itemId: "rec-ciclo", quantity: "1", unit: "PORTION", isSubRecipe: true, yieldPercent: 100 },
      ],
      inventoryItems: [
        { id: "item-carne", unit: "KG", yieldPercent: 100 },
        { id: "item-tomate", unit: "KG", yieldPercent: 80 },
      ],
    });

    const burgerLeaves = new Map((expanded.get("rec-burger") ?? []).map((l) => [l.itemId, l.qtyPerYield]));
    expect(burgerLeaves.get("item-carne")).toBeCloseTo(0.2, 6);
    expect(burgerLeaves.get("item-tomate")).toBeCloseTo(0.0125, 6);
    expect(expanded.get("rec-ciclo")).toEqual([]);
  });

  it("no resta doble transfersOutQty y aplica conversiones + yieldPercent en ventas legadas", async () => {
    vi.spyOn(InventoryReportsService, "getUsageReport").mockResolvedValue({
      branchId: "branch-1",
      period: { start: "2026-11-01T00:00:00.000Z", end: "2026-11-30T00:00:00.000Z" },
      totalUsageCostCents: 40000,
      rows: [
        {
          itemId: "item-carne",
          itemName: "Carne Res",
          sku: "CAR-01",
          unit: "KG",
          beginningQty: 10,
          receivedQty: -3, // transferencia saliente de 3 KG ya descontada
          endingQty: 5,
          usageQty: 2, // 10 + (-3) - 5 = 2 KG reales usados
          unitCostCents: 20000,
          usageCostCents: 40000,
        },
      ],
    });

    vi.mocked(db.selectDistinctOn).mockImplementation(() => {
      const c: Record<string, unknown> = {};
      c.from = vi.fn().mockReturnValue(c);
      c.innerJoin = vi.fn().mockReturnValue(c);
      c.where = vi.fn().mockReturnValue(c);
      c.orderBy = vi.fn().mockResolvedValue([]); // sin revisiones -> cae a fallback batch
      return c as never;
    });

    let invItemsCalls = 0;
    vi.mocked(db.select).mockImplementation(() => {
      let tbl: unknown = null;
      const c: Record<string, unknown> = {};
      c.from = vi.fn().mockImplementation((t: unknown) => {
        tbl = t;
        return c;
      });
      c.where = vi.fn().mockImplementation(() => {
        if (tbl === salesEntries) {
          // 10 porciones vendidas; cada porción usa 150 g con 75% rendimiento = 0.2 KG => 2.0 KG teórico
          return Promise.resolve([
            {
              companyId: "comp-1",
              branchId: "branch-1",
              recipeId: "rec-burger",
              saleDate: new Date("2026-11-10T00:00:00.000Z"),
              quantitySold: "10.00",
            },
          ]);
        }
        if (tbl === recipes) {
          return Promise.resolve([{ id: "rec-burger", baseYield: "1", unit: "PORTION" }]);
        }
        if (tbl === recipeItems) {
          return Promise.resolve([
            {
              recipeId: "rec-burger",
              itemId: "item-carne",
              quantity: "150",
              unit: "G",
              isSubRecipe: false,
              yieldPercent: 75,
            },
          ]);
        }
        if (tbl === unitConversions) {
          return Promise.resolve([]);
        }
        if (tbl === inventoryItems) {
          invItemsCalls++;
          return Promise.resolve([
            {
              id: "item-carne",
              name: "Carne Res",
              sku: "CAR-01",
              unit: "KG",
              yieldPercent: 100,
              averageCost: 20000,
              lastCost: 20000,
              standardCost: 20000,
            },
          ]);
        }
        if (tbl === inventoryMovements) {
          return c;
        }
        return Promise.resolve([]);
      });
      c.groupBy = vi.fn().mockImplementation(() => {
        // Transferencia saliente de 3 KG ya contemplada en getUsageReport
        return Promise.resolve([{ itemId: "item-carne", type: "TRANSFER", qty: "-3.0000" }]);
      });
      return c as never;
    });

    const report = await ReportsService.getVarianceReport(
      "branch-1",
      new Date("2026-11-01T00:00:00.000Z"),
      new Date("2026-11-30T23:59:59.000Z"),
    );

    expect(report).toHaveLength(1);
    expect(report[0].theoreticalQty).toBe(2);
    expect(report[0].actualQty).toBe(2);
    expect(report[0].transfersOutQty).toBe(3); // informativo
    expect(report[0].varianceQty).toBe(0); // NO es -3
    expect(report[0].variancePercent).toBe(0);
    expect(report[0].status).toBe("SUCCESS");
    expect(invItemsCalls).toBe(2); // 1 batch para grafo + 1 batch para metadata (cero N+1)
  });

  it("prioriza sales_consumption_revisions.recipeSnapshot histórico sin duplicar salesEntries", async () => {
    const historicalSnapshot = await buildSaleRecipeSnapshot("comp-1", "rec-burger", {
      recipe: async () => ({
        id: "rec-burger",
        companyId: "comp-1",
        baseYield: "1.00",
        unit: "PORTION",
        items: [
          {
            id: "line-1",
            itemId: "item-carne",
            quantity: "100.0000",
            unit: "G",
            isSubRecipe: false,
            yieldPercent: 100,
          },
        ],
      }),
      ingredient: async () => ({ id: "item-carne", companyId: "comp-1", unit: "KG" }),
      conversions: async () => [
        { id: "conv-1", companyId: "comp-1", fromUnit: "G", toUnit: "KG", factor: "0.001000" },
      ],
    });

    vi.spyOn(InventoryReportsService, "getUsageReport").mockResolvedValue({
      branchId: "branch-1",
      period: { start: "2026-11-01T00:00:00.000Z", end: "2026-11-30T00:00:00.000Z" },
      totalUsageCostCents: 20000,
      rows: [
        {
          itemId: "item-carne",
          itemName: "Carne Res",
          sku: "CAR-01",
          unit: "KG",
          beginningQty: 5,
          receivedQty: 0,
          endingQty: 4,
          usageQty: 1,
          unitCostCents: 20000,
          usageCostCents: 20000,
        },
      ],
    });

    vi.mocked(db.selectDistinctOn).mockImplementation(() => {
      const c: Record<string, unknown> = {};
      c.from = vi.fn().mockReturnValue(c);
      c.innerJoin = vi.fn().mockReturnValue(c);
      c.where = vi.fn().mockReturnValue(c);
      c.orderBy = vi.fn().mockResolvedValue([
        {
          identityId: "id-1",
          recipeId: "rec-burger",
          quantitySold: "10.00", // 10 × 0.1 KG = 1.0 KG histórico
          recipeSnapshot: historicalSnapshot,
          saleDay: "2026-11-10",
        },
      ]);
      return c as never;
    });

    let recipeTableQueried = false;
    vi.mocked(db.select).mockImplementation(() => {
      let tbl: unknown = null;
      const c: Record<string, unknown> = {};
      c.from = vi.fn().mockImplementation((t: unknown) => {
        tbl = t;
        if (t === recipes) recipeTableQueried = true;
        return c;
      });
      c.where = vi.fn().mockImplementation(() => {
        if (tbl === salesEntries) {
          // Misma venta proyectada en sales_entries: ya cubierta por la revisión
          return Promise.resolve([
            {
              companyId: "comp-1",
              branchId: "branch-1",
              recipeId: "rec-burger",
              saleDate: new Date("2026-11-10T00:00:00.000Z"),
              quantitySold: "10.00",
            },
          ]);
        }
        if (tbl === inventoryItems) {
          return Promise.resolve([
            {
              id: "item-carne",
              name: "Carne Res",
              sku: "CAR-01",
              unit: "KG",
              averageCost: 20000,
              lastCost: 20000,
              standardCost: 20000,
            },
          ]);
        }
        if (tbl === inventoryMovements) return c;
        return Promise.resolve([]);
      });
      c.groupBy = vi.fn().mockResolvedValue([]);
      return c as never;
    });

    const report = await ReportsService.getVarianceReport(
      "branch-1",
      new Date("2026-11-01T00:00:00.000Z"),
      new Date("2026-11-30T23:59:59.000Z"),
    );

    expect(recipeTableQueried).toBe(false); // No tocó la ficha mutable actual
    expect(report).toHaveLength(1);
    expect(report[0].theoreticalQty).toBe(1);
    expect(report[0].varianceQty).toBe(0);
    expect(report[0].status).toBe("SUCCESS");
  });
});
