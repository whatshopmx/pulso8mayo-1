import { describe, expect, it } from "vitest";
import {
  proratedTaxReclassificationCents,
  resolveTaxRoleEntry,
  settlementPendingVatCents,
} from "@/lib/services/accounting/tax-reclassification";

describe("cash-basis VAT prorating & settlement bridge reclassification", () => {
  it("conserves every cent of VAT across 3 partial payments of a non-divisible invoice", () => {
    // Total = $1,160.00 (116_000c), IVA = $160.00 (16_000c), paid in 3 slices: 38_666 + 38_667 + 38_667 = 116_000
    const payments = [38_666, 38_667, 38_667];
    let paid = 0;
    let reclassified = 0;
    const deltas: number[] = [];

    for (const p of payments) {
      const delta = proratedTaxReclassificationCents({
        totalPayableCents: 116_000,
        totalTaxCents: 16_000,
        previouslyPaidCents: paid,
        previouslyReclassifiedTaxCents: reclassified,
        paymentAmountCents: p,
      });
      deltas.push(delta);
      paid += p;
      reclassified += delta;
    }

    expect(paid).toBe(116_000);
    expect(reclassified).toBe(16_000);
    expect(deltas).toEqual([5333, 5334, 5333]);
  });

  it("handles zero VAT, single full payment, and rejects overpayments", () => {
    expect(
      proratedTaxReclassificationCents({
        totalPayableCents: 100_000,
        totalTaxCents: 0,
        previouslyPaidCents: 0,
        previouslyReclassifiedTaxCents: 0,
        paymentAmountCents: 100_000,
      }),
    ).toBe(0);

    expect(
      proratedTaxReclassificationCents({
        totalPayableCents: 116_000,
        totalTaxCents: 16_000,
        previouslyPaidCents: 0,
        previouslyReclassifiedTaxCents: 0,
        paymentAmountCents: 116_000,
      }),
    ).toBe(16_000);

    expect(() =>
      proratedTaxReclassificationCents({
        totalPayableCents: 100_000,
        totalTaxCents: 10_000,
        previouslyPaidCents: 60_000,
        previouslyReclassifiedTaxCents: 6_000,
        paymentAmountCents: 50_000,
      }),
    ).toThrow();
  });

  it("computes effective bridge ratio on TPV/delivery settlements without taxing tips and drains pending VAT cleanly", () => {
    // Sale on card: $1,000 subtotal + $160 IVA + $100 tip = $1,260 receivable, $160 pending VAT
    // Settled in 2 batches: $630 + $630
    const first = settlementPendingVatCents({
      grossSettledCents: 63_000,
      totalReceivableOutstandingCents: 126_000,
      pendingSalesTaxBalanceCents: 16_000,
    });
    expect(first).toBe(8_000);

    const second = settlementPendingVatCents({
      grossSettledCents: 63_000,
      totalReceivableOutstandingCents: 63_000,
      pendingSalesTaxBalanceCents: 8_000,
    });
    expect(second).toBe(8_000);
    expect(first + second).toBe(16_000);

    // Zero pending VAT -> never goes negative
    expect(
      settlementPendingVatCents({
        grossSettledCents: 50_000,
        totalReceivableOutstandingCents: 100_000,
        pendingSalesTaxBalanceCents: 0,
      }),
    ).toBe(0);
  });

  it("prefers new Mexican fiscal role and falls back to legacy role", () => {
    const modern = [
      { role: "RECOVERABLE_TAX_PENDING", accountId: "a-pending" },
      { role: "RECOVERABLE_TAX", accountId: "a-legacy" },
    ];
    expect(resolveTaxRoleEntry(modern, "RECOVERABLE_TAX_PENDING", "RECOVERABLE_TAX")).toEqual({
      entry: modern[0],
      role: "RECOVERABLE_TAX_PENDING",
    });

    const legacy = [{ role: "RECOVERABLE_TAX", accountId: "a-legacy" }];
    expect(resolveTaxRoleEntry(legacy, "RECOVERABLE_TAX_PENDING", "RECOVERABLE_TAX")).toEqual({
      entry: legacy[0],
      role: "RECOVERABLE_TAX",
    });
  });
});
