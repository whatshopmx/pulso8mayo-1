import { describe, expect, it, vi } from "vitest";
import { TreasuryService } from "@/lib/services/treasury-service";

function makeSelectChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.from = self;
  chain.where = self;
  chain.orderBy = self;
  chain.for = self;
  chain.limit = () => Promise.resolve(result);
  chain.then = (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
    Promise.resolve(result).then(resolve, reject);
  return chain;
}

describe("TreasuryService.assertCounterpartyPayable — dueDate guard", () => {
  const companyId = "00000000-0000-4000-8000-000000000001";

  it("rejects INVOICE without dueDate", async () => {
    const invoiceDoc = {
      id: "00000000-0000-4000-8000-000000000010",
      companyId,
      destination: "INVENTORY_PURCHASE",
      serviceOrderId: null,
      paymentStatus: "PENDING",
      satStatus: "VIGENTE",
      matchStatus: "MATCHED",
      supplierId: "00000000-0000-4000-8000-000000000020",
      dueDate: null,
      total: 100_00,
    };

    const selectQueue = [[invoiceDoc], []];
    const tx = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      select: vi.fn(() => makeSelectChain(selectQueue.shift() ?? [])),
      query: {
        invoices: {
          findFirst: vi.fn().mockResolvedValue(invoiceDoc),
        },
      },
    };

    await expect(
      TreasuryService.assertCounterpartyPayable(
        { companyId, itemType: "INVOICE", referenceId: invoiceDoc.id },
        tx as never,
      ),
    ).rejects.toThrow(/no tiene fecha de vencimiento/i);
  });

  it("rejects OPERATING_EXPENSE without dueDate", async () => {
    const expenseDoc = {
      id: "00000000-0000-4000-8000-000000000011",
      companyId,
      status: "APPROVED",
      category: "OTROS",
      invoiceId: null,
      payeeId: "00000000-0000-4000-8000-000000000021",
      dueDate: null,
      amount: 50_00,
    };

    const selectQueue = [[expenseDoc]];
    const tx = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      select: vi.fn(() => makeSelectChain(selectQueue.shift() ?? [])),
      query: {
        operatingExpenses: {
          findFirst: vi.fn().mockResolvedValue(expenseDoc),
        },
      },
    };

    await expect(
      TreasuryService.assertCounterpartyPayable(
        { companyId, itemType: "OPERATING_EXPENSE", referenceId: expenseDoc.id },
        tx as never,
      ),
    ).rejects.toThrow(/no tiene fecha de vencimiento/i);
  });

  it("rejects SERVICE_ORDER when its linked CFDI has no dueDate", async () => {
    const orderDoc = {
      id: "00000000-0000-4000-8000-000000000012",
      companyId,
      folio: "OS-SUC1-2026-0001",
      status: "CLOSED",
      serviceProviderId: null,
    };
    const soInvoiceDoc = {
      id: "00000000-0000-4000-8000-000000000013",
      companyId,
      serviceOrderId: orderDoc.id,
      destination: "SERVICE_ORDER",
      currency: "MXN",
      paymentStatus: "PENDING",
      satStatus: "VIGENTE",
      payeeId: "00000000-0000-4000-8000-000000000022",
      dueDate: null,
      total: 120_00,
    };

    const selectQueue = [
      [orderDoc],
      [soInvoiceDoc],
      [],
      [orderDoc],
      [soInvoiceDoc],
    ];
    const tx = {
      execute: vi.fn().mockResolvedValue({ rows: [] }),
      select: vi.fn(() => makeSelectChain(selectQueue.shift() ?? [])),
      query: {},
    };

    await expect(
      TreasuryService.assertCounterpartyPayable(
        { companyId, itemType: "SERVICE_ORDER", referenceId: orderDoc.id },
        tx as never,
      ),
    ).rejects.toThrow(/no tiene fecha de vencimiento/i);
  });
});
