import { describe, it, expect } from "vitest";
import { InvoiceMatchingService } from "@/lib/services/invoice-matching-service";

function createMockExecutor(
  poItems: Array<{ itemId: string; orderedQuantity: string; unitCost: number; notes?: string }>,
  recItems: Array<{ itemId: string; receivedQuantity: string; unitCost: number; notes?: string }>
) {
  let selectCall = 0;
  return {
    select: () => ({
      from: () => ({
        where: async () => {
          selectCall += 1;
          return selectCall === 1 ? poItems : recItems;
        },
      }),
    }),
  } as any;
}

describe("InvoiceMatchingService.perform3WayMatch (Task 9)", () => {
  it("flags QUANTITY discrepancy when ordered=100, received=60, invoiced=100", async () => {
    const executor = createMockExecutor(
      [{ itemId: "item-1", orderedQuantity: "100", unitCost: 5000, notes: "Pollo" }],
      [{ itemId: "item-1", receivedQuantity: "60", unitCost: 5000, notes: "Pollo" }]
    );

    const result = await InvoiceMatchingService.perform3WayMatch(
      "po-1",
      "rec-1",
      [{ itemId: "item-1", quantity: 100, unitCostCents: 5000 }],
      5,
      executor
    );

    expect(result.isPerfectMatch).toBe(false);
    expect(result.quantityDiscrepancy).toBe(true);
    expect(result.details[0].discrepancyType).toBe("QUANTITY");
    expect(result.details[0].receivedQty).toBe(60);
    expect(result.details[0].invoicedQty).toBe(100);
  });

  it("approves perfect match when received=invoiced=100 and ordered=100", async () => {
    const executor = createMockExecutor(
      [{ itemId: "item-1", orderedQuantity: "100", unitCost: 5000, notes: "Pollo" }],
      [{ itemId: "item-1", receivedQuantity: "100", unitCost: 5000, notes: "Pollo" }]
    );

    const result = await InvoiceMatchingService.perform3WayMatch(
      "po-1",
      "rec-1",
      [{ itemId: "item-1", quantity: 100, unitCostCents: 5000 }],
      5,
      executor
    );

    expect(result.isPerfectMatch).toBe(true);
    expect(result.quantityDiscrepancy).toBe(false);
    expect(result.details[0].discrepancyType).toBe("NONE");
  });

  it("allows legitimate partial delivery when received=60 and invoiced=60 (ordered=100)", async () => {
    const executor = createMockExecutor(
      [{ itemId: "item-1", orderedQuantity: "100", unitCost: 5000, notes: "Pollo" }],
      [{ itemId: "item-1", receivedQuantity: "60", unitCost: 5000, notes: "Pollo" }]
    );

    const result = await InvoiceMatchingService.perform3WayMatch(
      "po-1",
      "rec-1",
      [{ itemId: "item-1", quantity: 60, unitCostCents: 5000 }],
      5,
      executor
    );

    expect(result.isPerfectMatch).toBe(true);
    expect(result.quantityDiscrepancy).toBe(false);
  });

  it("flags QUANTITY discrepancy when unauthorized over-delivery is invoiced (ordered=100, received=120, invoiced=120)", async () => {
    const executor = createMockExecutor(
      [{ itemId: "item-1", orderedQuantity: "100", unitCost: 5000, notes: "Pollo" }],
      [{ itemId: "item-1", receivedQuantity: "120", unitCost: 5000, notes: "Pollo" }]
    );

    const result = await InvoiceMatchingService.perform3WayMatch(
      "po-1",
      "rec-1",
      [{ itemId: "item-1", quantity: 120, unitCostCents: 5000 }],
      5,
      executor
    );

    expect(result.isPerfectMatch).toBe(false);
    expect(result.quantityDiscrepancy).toBe(true);
  });
});
