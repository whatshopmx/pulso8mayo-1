import { describe, it, expect, vi, beforeEach } from "vitest";
import { InventoryService } from "@/lib/services/inventory-service";

describe("INV-REM-07: averageCost ponderado multi-sucursal y lastCost determinista", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calcula averageCost ponderado de toda la cadena y usa el lote más reciente (batches[0]) para lastCost", async () => {
    const itemUpdates: Array<Record<string, unknown>> = [];

    // Mock del executor dentro de recordMovement:
    // Simula que el query ordenado DESC devuelve primero el lote recién recibido
    // en Sucursal B (5 kg @ $120 = 12000c) y luego el stock existente en Sucursal A (100 kg @ $90 = 9000c).
    const mockTx = {
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockReturnValue({
          returning: vi.fn().mockResolvedValue([{ id: "mov-1" }]),
        }),
      }),
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("averageCost" in vals) {
            itemUpdates.push(vals);
          }
          return { where: vi.fn().mockResolvedValue(undefined) };
        }),
      })),
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockResolvedValue([
              { unitCost: 12000, currentQuantity: "5.0000" }, // más reciente (Sucursal B)
              { unitCost: 9000, currentQuantity: "100.0000" }, // existente (Sucursal A)
            ]),
          }),
        }),
      }),
    };

    await InventoryService.recordMovement(
      {
        branchId: "branch-b",
        itemId: "item-1",
        batchId: "batch-b1",
        type: "RECEIVING",
        quantityChange: 5,
        performedBy: "user-1",
      },
      mockTx as never,
    );

    expect(itemUpdates).toHaveLength(1);
    // Promedio ponderado real: (5*12000 + 100*9000) / 105 = 960000 / 105 = 9143 centavos
    // (Antes sobrescribía con 12000 solo de Sucursal B!)
    expect(itemUpdates[0].averageCost).toBe(9143);
    // lastCost determinista = batches[0].unitCost = 12000
    expect(itemUpdates[0].lastCost).toBe(12000);
  });
});
