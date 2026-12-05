import { describe, it, expect, vi, beforeEach } from "vitest";
import { InventoryReportsService } from "@/lib/services/inventory-reports-service";
import { db } from "@/lib/db";
import { withBranchContext } from "@/lib/db/tenant-context";
import {
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryWaste,
  stockCounts,
} from "@/lib/db/schema";

vi.mock("@/lib/db", () => ({
  db: { select: vi.fn() },
}));

vi.mock("@/lib/db/tenant-context", () => ({
  withBranchContext: vi.fn(),
  withCompanyContext: vi.fn(),
}));

describe("INV-REM-08: precisión de reportes Valuación, Uso Real y Mermas (HOLD_TIME)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getValuationReport ignora lotes <= 0 y calcula costo unitario promedio ponderado", async () => {
    const chain: Record<string, unknown> = {};
    chain.from = vi.fn().mockReturnValue(chain);
    chain.innerJoin = vi.fn().mockReturnValue(chain);
    chain.where = vi.fn().mockResolvedValue([
      {
        itemId: "item-1",
        quantity: "10.0000",
        unitCost: 10000,
        averageCost: 10000,
        lastCost: 10000,
        standardCost: 10000,
        itemName: "Carne",
        category: "Proteína",
        unit: "KG",
      },
      {
        itemId: "item-1",
        quantity: "30.0000",
        unitCost: 14000,
        averageCost: 13000,
        lastCost: 14000,
        standardCost: 10000,
        itemName: "Carne",
        category: "Proteína",
        unit: "KG",
      },
      {
        itemId: "item-1",
        quantity: "-5.0000", // saldo corrupto negativo debe excluirse
        unitCost: 14000,
        averageCost: 13000,
        lastCost: 14000,
        standardCost: 10000,
        itemName: "Carne",
        category: "Proteína",
        unit: "KG",
      },
    ]);
    vi.mocked(db.select).mockReturnValue(chain as never);

    const report = await InventoryReportsService.getValuationReport("comp-1", "branch-1");
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0].quantityOnHand).toBe(40);
    // 10*10000 + 30*14000 = 520000 -> costo unitario ponderado = 520000 / 40 = 13000
    expect(report.rows[0].totalValueCents).toBe(520000);
    expect(report.rows[0].effectiveUnitCostCents).toBe(13000);
  });

  it("getUsageReport contempla transferencias netas para no inflar el consumo de la sucursal origen", async () => {
    let stockCountCall = 0;
    const fakeTx = {
      selectDistinctOn: vi.fn().mockImplementation(() => {
        const call = ++stockCountCall;
        const rows = call === 1 ? [{ itemId: "item-1", qty: "50.0000" }] : [{ itemId: "item-1", qty: "20.0000" }];
        const c: Record<string, unknown> = {};
        c.from = vi.fn().mockReturnValue(c);
        c.where = vi.fn().mockReturnValue(c);
        c.orderBy = vi.fn().mockResolvedValue(rows);
        return c;
      }),
      select: vi.fn().mockImplementation(() => {
        let tbl: unknown = null;
        const c: Record<string, unknown> = {};
        c.from = vi.fn().mockImplementation((t: unknown) => {
          tbl = t;
          return c;
        });
        c.where = vi.fn().mockImplementation(() => {
          if (tbl === inventoryItems) {
            return Promise.resolve([
              { id: "item-1", name: "Pollo", sku: "POL-1", unit: "KG", averageCost: 10000, lastCost: 10000, standardCost: 10000 },
            ]);
          }
          return c;
        });
        c.groupBy = vi.fn().mockImplementation(() => {
          // Simula: recibió +10 kg y transfirió fuera -20 kg -> neto -10 kg
          if (tbl === inventoryMovements) {
            return Promise.resolve([{ itemId: "item-1", received: "-10.0000" }]);
          }
          return Promise.resolve([]);
        });
        return c;
      }),
    };
    vi.mocked(withBranchContext).mockImplementation(async (_branchId, fn) => fn(fakeTx as never));

    const report = await InventoryReportsService.getUsageReport(
      "branch-1",
      new Date("2026-11-01"),
      new Date("2026-11-30"),
    );

    // Inicial 50 + FlujoNeto (-10) - Final 20 = Uso real 20 kg (no 40 kg)
    expect(report.rows[0].usageQty).toBe(20);
    expect(report.rows[0].usageCostCents).toBe(200000);
    expect(stockCounts).toBeDefined();
    expect(inventoryBatches).toBeDefined();
  });

  it("getWasteReport incluye mermas HOLD_TIME (itemId null) en byItem y cuadra con totalLossCents", async () => {
    let callIdx = 0;
    vi.mocked(db.select).mockImplementation(() => {
      const idx = ++callIdx;
      const c: Record<string, unknown> = {};
      c.from = vi.fn().mockReturnValue(c);
      c.leftJoin = vi.fn().mockReturnValue(c);
      c.where = vi.fn().mockReturnValue(c);
      c.groupBy = vi.fn().mockResolvedValue(
        idx === 1
          ? [
              { reason: "EXPIRED", entries: 1, lossCents: 15000 },
              { reason: "HOLD_TIME", entries: 2, lossCents: 8000 },
            ]
          : [
              { itemId: "item-1", recipeId: null, itemName: "Leche", recipeName: null, unit: "L", entries: 1, quantity: "5.0000", lossCents: 15000 },
              { itemId: null, recipeId: "rec-1", itemName: null, recipeName: "Alitas BBQ", unit: "PORTION", entries: 2, quantity: "4.0000", lossCents: 8000 },
            ],
      );
      return c as never;
    });

    const report = await InventoryReportsService.getWasteReport(
      "comp-1",
      new Date("2026-11-01"),
      new Date("2026-11-30"),
    );

    expect(report.totalLossCents).toBe(23000);
    expect(report.byItem).toHaveLength(2);
    expect(report.byItem.reduce((s, r) => s + r.lossCents, 0)).toBe(report.totalLossCents);
    expect(report.byItem[1].itemName).toContain("Alitas BBQ");
    expect(inventoryWaste).toBeDefined();
  });
});
