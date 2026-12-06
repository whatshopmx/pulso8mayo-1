import { describe, it, expect, vi, beforeEach } from "vitest";
import { explodeRecipeWasteWithFefo } from "@/lib/services/recipe-waste-service";
import * as fefoAllocator from "@/lib/services/fefo-allocator";
import {
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  recipeItems,
  recipes,
  unitConversions,
} from "@/lib/db/schema";

describe("QSR-INV-05 (Task 7): explosión FEFO de merma por platillo / receta terminada", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function buildFakeTx(params: {
    batchesByItem: Record<string, Array<{ id: string; currentQuantity: string; unitCost: number; status: string }>>;
  }) {
    const batchUpdates: Array<Record<string, unknown>> = [];
    const movementsInserted: Array<Record<string, unknown>> = [];

    const tx = {
      select: vi.fn().mockImplementation(() => {
        let tbl: unknown = null;
        const c: Record<string, unknown> = {};
        c.from = vi.fn().mockImplementation((t: unknown) => {
          tbl = t;
          return c;
        });
        c.where = vi.fn().mockImplementation(() => {
          if (tbl === recipes) {
            return Promise.resolve([{ id: "rec-burger", baseYield: "1", unit: "PORTION" }]);
          }
          if (tbl === recipeItems) {
            return Promise.resolve([
              // 150 g de carne con rendimiento 75% => 0.2 KG por burger => 3 burgers = 0.6 KG
              { recipeId: "rec-burger", itemId: "item-carne", quantity: "150", unit: "G", isSubRecipe: false, yieldPercent: 75 },
              // 1 pan por burger => 3 burgers = 3 UNIT
              { recipeId: "rec-burger", itemId: "item-pan", quantity: "1", unit: "UNIT", isSubRecipe: false, yieldPercent: 100 },
            ]);
          }
          if (tbl === inventoryItems) {
            return Promise.resolve([
              { id: "item-carne", name: "Carne Res", unit: "KG", yieldPercent: 100, averageCost: 20000, lastCost: 20000, standardCost: 20000 },
              { id: "item-pan", name: "Pan Brioche", unit: "UNIT", yieldPercent: 100, averageCost: 800, lastCost: 800, standardCost: 800 },
            ]);
          }
          if (tbl === unitConversions) {
            return Promise.resolve([]);
          }
          if (tbl === inventoryBatches) {
            return Promise.resolve([
              ...(params.batchesByItem["item-carne"] ?? []),
              ...(params.batchesByItem["item-pan"] ?? []),
            ]);
          }
          return Promise.resolve([]);
        });
        return c;
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((payload: Record<string, unknown>) => ({
          where: vi.fn().mockImplementation(async () => {
            batchUpdates.push(payload);
          }),
        })),
      })),
      insert: vi.fn().mockImplementation((tbl: unknown) => ({
        values: vi.fn().mockImplementation(async (payload: Record<string, unknown>) => {
          if (tbl === inventoryMovements) movementsInserted.push(payload);
        }),
      })),
    };

    return { tx, batchUpdates, movementsInserted };
  }

  it("descuenta ingredientes por FEFO, marca lote agotado DEPLETED y calcula costo real en CUSTOMER_RETURN", async () => {
    const { tx, batchUpdates, movementsInserted } = buildFakeTx({
      batchesByItem: {
        "item-carne": [
          { id: "b-carne-1", currentQuantity: "0.4000", unitCost: 20000, status: "AVAILABLE" },
          { id: "b-carne-2", currentQuantity: "2.0000", unitCost: 25000, status: "AVAILABLE" },
        ],
        "item-pan": [
          { id: "b-pan-1", currentQuantity: "10.0000", unitCost: 800, status: "AVAILABLE" },
        ],
      },
    });

    vi.spyOn(fefoAllocator, "allocateScopedBatches").mockImplementation(async (_tx, req) => {
      if (req.itemId === "item-carne") {
        // 0.6 KG dividido en 0.4 KG del lote 1 + 0.2 KG del lote 2
        return {
          allocations: [
            { batchId: "b-carne-1", quantity: 0.4, expirationDate: null },
            { batchId: "b-carne-2", quantity: 0.2, expirationDate: null },
          ],
          allocatedQuantity: 0.6,
          shortfallQuantity: 0,
        } as never;
      }
      return {
        allocations: [{ batchId: "b-pan-1", quantity: 3, expirationDate: null }],
        allocatedQuantity: 3,
        shortfallQuantity: 0,
      } as never;
    });

    const result = await explodeRecipeWasteWithFefo(tx as never, {
      companyId: "comp-1",
      branchId: "branch-1",
      recipeId: "rec-burger",
      quantity: 3,
      reason: "CUSTOMER_RETURN",
      wasteId: "waste-1",
      actorId: "user-1",
    });

    // Costo: 0.4*20000 (8000) + 0.2*25000 (5000) + 3*800 (2400) = 15400 centavos ($154.00 MXN)
    expect(result.totalLossCents).toBe(15400);
    expect(result.costPerUnitCents).toBe(Math.round(15400 / 3));
    expect(result.deductions).toHaveLength(3);
    expect(batchUpdates[0]).toMatchObject({ status: "DEPLETED" }); // b-carne-1 quedó en 0
    expect(batchUpdates[1]).toMatchObject({ status: "AVAILABLE" }); // b-carne-2 conserva 1.8
    expect(movementsInserted).toHaveLength(3);
    expect(movementsInserted.every((m) => m.type === "WASTE")).toBe(true);
    expect(movementsInserted[0]).toMatchObject({
      referenceId: "recipe-waste:waste-1",
      quantityChange: "-0.4000",
    });
  });

  it("genera movimientos USAGE (no WASTE) cuando el motivo es COURTESY o STAFF", async () => {
    const { tx, movementsInserted } = buildFakeTx({
      batchesByItem: {
        "item-carne": [{ id: "b-carne-1", currentQuantity: "5.0000", unitCost: 20000, status: "AVAILABLE" }],
        "item-pan": [{ id: "b-pan-1", currentQuantity: "10.0000", unitCost: 800, status: "AVAILABLE" }],
      },
    });

    vi.spyOn(fefoAllocator, "allocateScopedBatches").mockImplementation(async (_tx, req) => {
      if (req.itemId === "item-carne") {
        return {
          allocations: [{ batchId: "b-carne-1", quantity: 0.2, expirationDate: null }],
          allocatedQuantity: 0.2,
          shortfallQuantity: 0,
        } as never;
      }
      return {
        allocations: [{ batchId: "b-pan-1", quantity: 1, expirationDate: null }],
        allocatedQuantity: 1,
        shortfallQuantity: 0,
      } as never;
    });

    await explodeRecipeWasteWithFefo(tx as never, {
      companyId: "comp-1",
      branchId: "branch-1",
      recipeId: "rec-burger",
      quantity: 1,
      reason: "COURTESY",
      wasteId: "waste-2",
      actorId: "user-1",
    });

    expect(movementsInserted.every((m) => m.type === "USAGE")).toBe(true);
  });

  it("rechaza atómicamente con OVER_QUANTITY (400) si falta stock de algún ingrediente", async () => {
    const { tx, batchUpdates, movementsInserted } = buildFakeTx({
      batchesByItem: {
        "item-carne": [],
        "item-pan": [{ id: "b-pan-1", currentQuantity: "10.0000", unitCost: 800, status: "AVAILABLE" }],
      },
    });

    vi.spyOn(fefoAllocator, "allocateScopedBatches").mockResolvedValue({
      allocations: [],
      allocatedQuantity: 0,
      shortfallQuantity: 0.6,
    } as never);

    await expect(
      explodeRecipeWasteWithFefo(tx as never, {
        companyId: "comp-1",
        branchId: "branch-1",
        recipeId: "rec-burger",
        quantity: 3,
        reason: "DAMAGED",
        wasteId: "waste-3",
        actorId: "user-1",
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      details: expect.objectContaining({ code: "OVER_QUANTITY" }),
    });

    expect(batchUpdates).toHaveLength(0);
    expect(movementsInserted).toHaveLength(0);
  });
});
