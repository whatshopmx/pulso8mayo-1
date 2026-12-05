import { describe, it, expect, vi, beforeEach } from "vitest";
import { InventoryService } from "@/lib/services/inventory-service";
import {
  getTransferCapability,
  assertTransferWriteEnabled,
  TRANSFER_TRACEABILITY_FLAG,
} from "@/lib/inventory/transfer-capability";

describe("INV-REM-09: ajustes negativos FEFO sin saldos negativos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reparte un ajuste negativo de -5 kg entre lotes FEFO (3 kg + 4 kg) y marca el primero CONSUMED", async () => {
    const movementsInserted: Array<Record<string, unknown>> = [];
    const statusUpdates: Array<Record<string, unknown>> = [];

    const mockTx = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockResolvedValue([
              { id: "batch-1", currentQuantity: "3.0000" },
              { id: "batch-2", currentQuantity: "4.0000" },
            ]),
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          movementsInserted.push(vals);
          return {
            returning: vi.fn().mockResolvedValue([{ id: `mov-${movementsInserted.length}`, ...vals }]),
          };
        }),
      }),
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ("status" in vals) statusUpdates.push(vals);
          return { where: vi.fn().mockResolvedValue(undefined) };
        }),
      }),
    };

    await InventoryService.recordAdjustment(
      {
        branchId: "branch-1",
        itemId: "item-1",
        quantityChange: -5,
        reason: "Conteo físico semanal",
        performedBy: "user-1",
      },
      mockTx as never,
    );

    expect(movementsInserted).toHaveLength(2);
    expect(movementsInserted[0]).toEqual(
      expect.objectContaining({ batchId: "batch-1", quantityChange: "-3", type: "ADJUSTMENT" }),
    );
    expect(movementsInserted[1]).toEqual(
      expect.objectContaining({ batchId: "batch-2", quantityChange: "-2", type: "ADJUSTMENT" }),
    );
    // Solo batch-1 llegó a 0 y se marca CONSUMED; batch-2 queda con 2 kg AVAILABLE
    expect(statusUpdates).toHaveLength(1);
    expect(statusUpdates[0]).toEqual(expect.objectContaining({ status: "CONSUMED" }));
  });

  it("habilita envío y recepción de transferencias por defecto y respeta kill-switch en 0/false", () => {
    expect(getTransferCapability({}).enabled).toBe(true);
    expect(getTransferCapability({}).blockedActions).toEqual([]);
    expect(() => assertTransferWriteEnabled("ship", {})).not.toThrow();

    expect(getTransferCapability({ [TRANSFER_TRACEABILITY_FLAG]: "0" }).enabled).toBe(false);
    expect(getTransferCapability({ [TRANSFER_TRACEABILITY_FLAG]: "false" }).enabled).toBe(false);
    expect(() =>
      assertTransferWriteEnabled("receive", { [TRANSFER_TRACEABILITY_FLAG]: "0" }),
    ).toThrow();
  });
});
