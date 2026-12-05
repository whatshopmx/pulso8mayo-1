import { describe, it, expect } from "vitest";
import { evaluateBranchStockAlerts } from "@/lib/inngest/functions/cron-stock-check";
import * as inngestFns from "@/lib/inngest/functions";

describe("INV-REM-10: unificación de crons 6h, stock 0 y PAR por sucursal (INV-05)", () => {
  it("no exporta el cron duplicado cronInventoryChecks en lib/inngest/functions/index.ts", () => {
    expect("cronInventoryChecks" in inngestFns).toBe(false);
    expect("cronStockCheck" in inngestFns).toBe(true);
  });

  it("detecta ítems con stock 0 sin lotes como OUT_OF_STOCK con severidad CRITICA", () => {
    const alerts = evaluateBranchStockAlerts({
      branchId: "branch-1",
      branchName: "Roma Norte",
      items: [
        { id: "item-agotado", name: "Aguacate", minLevel: 10 },
        { id: "item-ok", name: "Sal", minLevel: 5 },
      ],
      stockByItemId: new Map([["item-ok", 8]]), // item-agotado no tiene lote
      branchParMinByItemId: new Map(),
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual(
      expect.objectContaining({
        itemId: "item-agotado",
        currentStock: 0,
        minLevel: 10,
        type: "OUT_OF_STOCK",
        severity: "CRITICA",
      }),
    );
  });

  it("respeta el minLevel configurado por sucursal (INV-05) sobre el minLevel global del catálogo", () => {
    const alerts = evaluateBranchStockAlerts({
      branchId: "branch-2",
      branchName: "Polanco",
      items: [{ id: "item-carne", name: "Arrachera", minLevel: 5 }],
      stockByItemId: new Map([["item-carne", 8]]),
      branchParMinByItemId: new Map([["item-carne", 20]]), // Polanco necesita mínimo 20 kg
    });

    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toEqual(
      expect.objectContaining({
        itemId: "item-carne",
        currentStock: 8,
        minLevel: 20,
        type: "LOW_STOCK",
        severity: "ALTA", // 8 < 20/2
      }),
    );
  });
});
