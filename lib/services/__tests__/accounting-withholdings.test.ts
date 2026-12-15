import { describe, expect, it } from "vitest";
import { buildExpenseRecognitionLines } from "@/lib/services/accounting/expense-adapter";
import { buildServiceOrderRecognitionLines } from "@/lib/services/accounting/service-order-adapter";

describe("Mexican ISR/IVA withholdings and IEPS double-entry posting", () => {
  it("balances arrendamiento expense (subtotal + IVA - retISR - retIVA = totalPayable)", () => {
    const lines = buildExpenseRecognitionLines({
      totalPayableCents: 953_333,
      taxCents: 160_000,
      iepsCents: 0,
      isrWithheldCents: 100_000,
      ivaWithheldCents: 106_667,
      expenseAccountId: "acc-rent",
      expenseCostCenterId: "cc-rent",
      payableAccountId: "acc-payable",
      payableCostCenterId: null,
      taxAccountId: "acc-iva-pending",
      isrWithheldAccountId: "acc-isr-ret",
      ivaWithheldAccountId: "acc-iva-ret",
      memo: "Renta Sucursal Roma",
    });

    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(1_160_000);
    expect(credits).toBe(1_160_000);
    expect(lines.find(l => l.accountId === "acc-rent")?.debitCents).toBe(1_000_000);
    expect(lines.find(l => l.accountId === "acc-iva-pending")?.debitCents).toBe(160_000);
    expect(lines.find(l => l.accountId === "acc-payable")?.creditCents).toBe(953_333);
    expect(lines.find(l => l.accountId === "acc-isr-ret")?.creditCents).toBe(100_000);
    expect(lines.find(l => l.accountId === "acc-iva-ret")?.creditCents).toBe(106_667);
  });

  it("balances service order with RESICO 1.25% ISR withholding + IEPS and rejects unbalanced totals", () => {
    const lines = buildServiceOrderRecognitionLines({
      subtotalCents: 200_000,
      taxCents: 32_000,
      iepsCents: 16_000,
      isrWithheldCents: 2_500,
      ivaWithheldCents: 0,
      totalCents: 245_500,
      expenseAccountId: "acc-maint",
      payableAccountId: "acc-payable",
      taxAccountId: "acc-iva-pending",
      iepsAccountId: "acc-ieps",
      isrWithheldAccountId: "acc-isr-ret",
      costCenterId: null,
      memo: "OS-001 Mantenimiento",
    });

    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(248_000);
    expect(credits).toBe(248_000);
    expect(lines.find(l => l.accountId === "acc-ieps")?.debitCents).toBe(16_000);
    expect(lines.find(l => l.accountId === "acc-isr-ret")?.creditCents).toBe(2_500);

    expect(() =>
      buildServiceOrderRecognitionLines({
        subtotalCents: 200_000,
        taxCents: 32_000,
        isrWithheldCents: 2_500,
        totalCents: 232_000, // wrong total (did not subtract retention)
        expenseAccountId: "acc-maint",
        payableAccountId: "acc-payable",
        taxAccountId: "acc-iva-pending",
        isrWithheldAccountId: "acc-isr-ret",
        costCenterId: null,
        memo: "OS-BAD",
      }),
    ).toThrow(/desglose fiscal/);
  });
});
