import { describe, expect, it } from "vitest";
import {
  buildServiceOrderPaymentLines,
  buildServiceOrderRecognitionLines,
} from "@/lib/services/accounting/service-order-adapter";
import { getManualReversalBlockReason } from "@/lib/services/accounting/journal-service";

describe("Service Order Double-Entry Accounting Lines", () => {
  it("builds balanced recognition journal lines (subtotal + IVA = payable)", () => {
    const lines = buildServiceOrderRecognitionLines({
      subtotalCents: 100_000,
      taxCents: 16_000,
      totalCents: 116_000,
      expenseAccountId: "acc-exp",
      payableAccountId: "acc-ap",
      taxAccountId: "acc-iva",
      costCenterId: "cc-mant",
      memo: "OS-001 Mantenimiento refrigeración",
    });

    const totalDebit = lines.reduce((s, l) => s + l.debitCents, 0);
    const totalCredit = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(totalDebit).toBe(116_000);
    expect(totalCredit).toBe(116_000);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatchObject({ accountId: "acc-exp", costCenterId: "cc-mant", debitCents: 100_000 });
    expect(lines[1]).toMatchObject({ accountId: "acc-iva", debitCents: 16_000 });
    expect(lines[2]).toMatchObject({ accountId: "acc-ap", creditCents: 116_000 });
  });

  it("rejects mismatched subtotal + tax vs total or missing IVA account when tax > 0", () => {
    expect(() =>
      buildServiceOrderRecognitionLines({
        subtotalCents: 100_000,
        taxCents: 10_000,
        totalCents: 116_000,
        expenseAccountId: "acc-exp",
        payableAccountId: "acc-ap",
        taxAccountId: "acc-iva",
        costCenterId: null,
        memo: "OS-002",
      }),
    ).toThrow(/no coincide/i);

    expect(() =>
      buildServiceOrderRecognitionLines({
        subtotalCents: 100_000,
        taxCents: 16_000,
        totalCents: 116_000,
        expenseAccountId: "acc-exp",
        payableAccountId: "acc-ap",
        taxAccountId: null,
        costCenterId: null,
        memo: "OS-003",
      }),
    ).toThrow(/IVA acreditable/i);
  });

  it("builds balanced payment journal lines (debit payable, credit bank)", () => {
    const lines = buildServiceOrderPaymentLines({
      amountCents: 116_000,
      payableAccountId: "acc-ap",
      paymentSourceAccountId: "acc-bank",
      memo: "Pago OS-001 · SPEI 123456",
    });

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ accountId: "acc-ap", debitCents: 116_000, creditCents: 0 });
    expect(lines[1]).toMatchObject({ accountId: "acc-bank", debitCents: 0, creditCents: 116_000 });
  });

  it("blocks manual reversal for SERVICE_ORDER and SERVICE_ORDER_PAYMENT while allowing manual journals", () => {
    expect(getManualReversalBlockReason("SERVICE_ORDER")).toMatch(/órdenes de servicio/i);
    expect(getManualReversalBlockReason("SERVICE_ORDER_PAYMENT")).toMatch(/órdenes de servicio/i);
    expect(getManualReversalBlockReason("DAILY_SALES_CUT")).toMatch(/devolución/i);
    expect(getManualReversalBlockReason("PURCHASE_INVOICE")).toMatch(/compras/i);
    expect(getManualReversalBlockReason(null)).toBeNull();
    expect(getManualReversalBlockReason("OPERATING_EXPENSE")).toBeNull();
  });
});
