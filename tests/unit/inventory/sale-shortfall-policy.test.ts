import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  resolveSaleShortfallPolicy,
  reconcileShortfallsForReceivedBatch,
  getOpenShortfallsSummary,
} from "@/lib/services/sale-shortfall-service";
import { inventoryBatches, inventoryConsumptionShortfalls, inventoryMovements } from "@/lib/db/schema";

describe("QSR-INV-03 (Tasks 4 & 5): política de déficit diferido y conciliación en recepción", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolveSaleShortfallPolicy conserva BLOCK por defecto ante null/desconocido y respeta DEFER_RECONCILE", () => {
    expect(resolveSaleShortfallPolicy(undefined)).toBe("BLOCK");
    expect(resolveSaleShortfallPolicy(null)).toBe("BLOCK");
    expect(resolveSaleShortfallPolicy("BLOCK")).toBe("BLOCK");
    expect(resolveSaleShortfallPolicy("UNKNOWN")).toBe("BLOCK");
    expect(resolveSaleShortfallPolicy("DEFER_RECONCILE")).toBe("DEFER_RECONCILE");
  });

  it("reconcileShortfallsForReceivedBatch liquida déficits FIFO (total y parcial) sin negativizar el lote", async () => {
    const batchUpdates: unknown[] = [];
    const shortfallUpdates: Array<Record<string, unknown>> = [];
    const insertedMovements: Array<Record<string, unknown>> = [];

    const fakeTx = {
      execute: vi.fn().mockResolvedValue({ rows: [{ installed: true }] }),
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockReturnValue({
              for: vi.fn().mockResolvedValue([
                { id: "sf-1", remainingQuantity: "3.0000" },
                { id: "sf-2", remainingQuantity: "4.0000" },
              ]),
            }),
          }),
        }),
      }),
      update: vi.fn().mockImplementation((table: unknown) => ({
        set: vi.fn().mockImplementation((payload: Record<string, unknown>) => ({
          where: vi.fn().mockImplementation(async () => {
            if (table === inventoryBatches) batchUpdates.push(payload);
            if (table === inventoryConsumptionShortfalls) shortfallUpdates.push(payload);
          }),
        })),
      })),
      insert: vi.fn().mockImplementation((table: unknown) => ({
        values: vi.fn().mockImplementation(async (payload: Record<string, unknown>) => {
          if (table === inventoryMovements) insertedMovements.push(payload);
        }),
      })),
    };

    // Llegan 5 KG para cubrir sf-1 (3 KG) por completo y sf-2 (4 KG) parcialmente (2 KG -> resta 2 KG)
    const result = await reconcileShortfallsForReceivedBatch(fakeTx as never, {
      companyId: "comp-1",
      branchId: "branch-1",
      itemId: "item-1",
      batchId: "batch-1",
      availableQuantity: 5,
      actorId: "user-1",
      receivingReportId: "rec-1",
    });

    expect(result).toEqual({
      reconciledCount: 2,
      reconciledQuantity: 5,
      remainingBatchQuantity: 0,
    });
    expect(batchUpdates).toHaveLength(2);
    expect(insertedMovements).toHaveLength(2);
    expect(insertedMovements[0]).toMatchObject({
      type: "USAGE",
      quantityChange: "-3.0000",
      referenceId: "shortfall-reconcile:sf-1",
    });
    expect(insertedMovements[1]).toMatchObject({
      type: "USAGE",
      quantityChange: "-2.0000",
      referenceId: "shortfall-reconcile:sf-2",
    });
    expect(shortfallUpdates[0]).toMatchObject({
      remainingQuantity: "0.0000",
      status: "RECONCILED",
    });
    expect(shortfallUpdates[1]).toMatchObject({
      remainingQuantity: "2.0000",
      status: "PARTIAL",
    });
  });

  it("getOpenShortfallsSummary devuelve 0 de forma segura si la tabla aún no existe (42P01)", async () => {
    const fakeExecutor = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockRejectedValue({ code: "42P01" }),
        }),
      }),
    };

    const summary = await getOpenShortfallsSummary("comp-1", "branch-1", fakeExecutor as never);
    expect(summary).toEqual({ openShortfallsCount: 0 });
  });
});
