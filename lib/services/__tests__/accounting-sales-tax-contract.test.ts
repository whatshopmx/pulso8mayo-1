import { describe, expect, it } from "vitest";
import {
  saleDeclarationSchema,
  salesComponents,
  splitSalesTaxByCollection,
} from "@/lib/services/accounting/sales-contract";

describe("Mexican sales tax rates (16%/0%/exempt), IEPS and cash-vs-pending VAT split", () => {
  it("splits VAT proportionally between cash (SALES_TAX_COLLECTED) and card/platform (SALES_TAX_PENDING) conserving every cent", () => {
    const sale = saleDeclarationSchema.parse({
      documentId: "00000000-0000-4000-8000-000000000001",
      cutId: "00000000-0000-4000-8000-000000000002",
      documentReference: "CORTE-001",
      reason: "Cierre diario validado",
      totalIncludesTaxAndTips: true,
      totalCents: 136_000,
      cashCents: 45_333,
      cardCents: 60_667,
      platformCents: 30_000,
      otherCents: 0,
      revenueCents: 100_000,
      revenueZeroRateCents: 10_000,
      revenueExemptCents: 5_000,
      discountCents: 0,
      taxCents: 16_000,
      iepsCents: 5_000,
      tipsCents: 0,
    });

    const split = splitSalesTaxByCollection(sale);
    expect(split.collectedCents + split.pendingCents).toBe(16_000);
    expect(split.collectedCents).toBe(5_333);
    expect(split.pendingCents).toBe(10_667);

    const components = salesComponents(sale, { splitSalesTax: true, splitRevenueRates: true });
    const debitSum = components.filter(c => c.debit).reduce((s, c) => s + c.amount, 0);
    const creditSum = components.filter(c => !c.debit).reduce((s, c) => s + c.amount, 0);
    expect(debitSum).toBe(136_000);
    expect(creditSum).toBe(136_000);

    expect(components.find(c => c.role === "SALES_TAX_COLLECTED")?.amount).toBe(5_333);
    expect(components.find(c => c.role === "SALES_TAX_PENDING")?.amount).toBe(10_667);
    expect(components.find(c => c.role === "SALES_REVENUE_ZERO")?.amount).toBe(10_000);
    expect(components.find(c => c.role === "SALES_REVENUE_EXEMPT")?.amount).toBe(5_000);
    expect(components.find(c => c.role === "IEPS_PAYABLE")?.amount).toBe(5_000);
  });

  it("keeps full backwards compatibility when optional Mexican fields are omitted and rule uses legacy SALES_TAX", () => {
    const legacy = saleDeclarationSchema.parse({
      documentId: "00000000-0000-4000-8000-000000000010",
      cutId: "00000000-0000-4000-8000-000000000020",
      documentReference: "CORTE-LEGACY",
      reason: "Cierre diario legado",
      totalIncludesTaxAndTips: true,
      totalCents: 116_000,
      cashCents: 116_000,
      cardCents: 0,
      platformCents: 0,
      otherCents: 0,
      revenueCents: 100_000,
      discountCents: 0,
      taxCents: 16_000,
      tipsCents: 0,
    });

    expect(legacy.revenueZeroRateCents).toBe(0);
    expect(legacy.revenueExemptCents).toBe(0);
    expect(legacy.iepsCents).toBe(0);

    const components = salesComponents(legacy, { splitSalesTax: false, splitRevenueRates: false });
    expect(components.find(c => c.role === "SALES_TAX")?.amount).toBe(16_000);
    expect(components.find(c => c.role === "SALES_TAX_COLLECTED")).toBeUndefined();
  });
});
