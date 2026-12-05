import { describe, it, expect, vi, beforeEach } from "vitest";
import { PurchaseOrderService } from "@/lib/services/purchase-order-service";
import { purchaseOrderItems, receivingReportItems, requisitionItems } from "@/lib/db/schema";

describe("INV-REM-04: precisión decimal numeric(12,4) en OC, recepción y requisiciones", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("el esquema Drizzle declara numeric(12,4) para cantidades de OC, recepción y requisiciones", () => {
    expect(purchaseOrderItems.orderedQuantity.columnType).toBe("PgNumeric");
    expect(purchaseOrderItems.receivedQuantity.columnType).toBe("PgNumeric");
    expect(receivingReportItems.orderedQuantity.columnType).toBe("PgNumeric");
    expect(receivingReportItems.receivedQuantity.columnType).toBe("PgNumeric");
    expect(receivingReportItems.discrepancyQty.columnType).toBe("PgNumeric");
    expect(requisitionItems.requestedQuantity.columnType).toBe("PgNumeric");
  });

  it("recordReceivedQuantity acumula decimales exactos sin redondear a entero y serializa a 4 decimales", async () => {
    const updateValues: unknown[] = [];
    const mockTx = {
      query: {
        purchaseOrderItems: {
          findFirst: vi.fn().mockResolvedValue({
            id: "poi-1",
            poId: "po-1",
            itemId: "item-1",
            orderedQuantity: "5.0000",
            receivedQuantity: "1.2500",
            status: "PARTIALLY_RECEIVED",
          }),
        },
      },
      update: vi.fn().mockImplementation(() => ({
        set: vi.fn().mockImplementation((vals: unknown) => {
          updateValues.push(vals);
          return { where: vi.fn().mockResolvedValue(undefined) };
        }),
      })),
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            { id: "poi-1", status: "PARTIALLY_RECEIVED", receivedQuantity: "3.7500" },
          ]),
        }),
      }),
    };

    const res = await PurchaseOrderService.recordReceivedQuantity(
      "po-1",
      "item-1",
      2.5,
      "user-1",
      mockTx as never,
    );

    expect(res.newReceived).toBe(3.75);
    expect(res.itemStatus).toBe("PARTIALLY_RECEIVED");
    expect(updateValues[0]).toEqual(
      expect.objectContaining({
        receivedQuantity: "3.7500",
        status: "PARTIALLY_RECEIVED",
      }),
    );
  });

  it("recordReceivedQuantity marca RECEIVED cuando la suma decimal alcanza orderedQuantity", async () => {
    const mockTx = {
      query: {
        purchaseOrderItems: {
          findFirst: vi.fn().mockResolvedValue({
            id: "poi-2",
            poId: "po-2",
            itemId: "item-1",
            orderedQuantity: "3.7500",
            receivedQuantity: "1.2500",
            status: "PARTIALLY_RECEIVED",
          }),
        },
      },
      update: vi.fn().mockReturnValue({
        set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) }),
      }),
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([
            { id: "poi-2", status: "RECEIVED", receivedQuantity: "3.7500" },
          ]),
        }),
      }),
    };

    const res = await PurchaseOrderService.recordReceivedQuantity(
      "po-2",
      "item-1",
      2.5,
      "user-1",
      mockTx as never,
    );

    expect(res.newReceived).toBe(3.75);
    expect(res.itemStatus).toBe("RECEIVED");
  });
});
