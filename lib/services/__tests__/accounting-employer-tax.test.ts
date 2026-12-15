import { describe, expect, it } from "vitest";
import {
  buildEmployerTaxPaymentPlan,
  buildEmployerTaxProvisionPlan,
  employerTaxProvisionSchema,
} from "@/lib/services/accounting/employer-tax-adapter";

describe("Mexican employer social security provision & payment (SUA / IDSE / ISN)", () => {
  it("builds balanced double-entry provision lines for IMSS, RCV, INFONAVIT 5% and ISN", () => {
    const lines = buildEmployerTaxProvisionPlan({
      imssEmployerCents: 450_000,
      rcvCents: 180_000,
      infonavitEmployerCents: 150_000,
      isnCents: 90_000,
    });

    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(870_000);
    expect(credits).toBe(870_000);

    expect(lines.find(l => l.role === "IMSS_EMPLOYER_EXPENSE")?.debitCents).toBe(630_000);
    expect(lines.find(l => l.role === "INFONAVIT_EXPENSE")?.debitCents).toBe(150_000);
    expect(lines.find(l => l.role === "ISN_EXPENSE")?.debitCents).toBe(90_000);
    expect(lines.find(l => l.role === "IMSS_PAYABLE")?.creditCents).toBe(450_000);
    expect(lines.find(l => l.role === "INFONAVIT_PAYABLE")?.creditCents).toBe(330_000);
    expect(lines.find(l => l.role === "ISN_PAYABLE")?.creditCents).toBe(90_000);
  });

  it("builds balanced payment lines settling all employer tax liabilities against PAYMENT_SOURCE", () => {
    const lines = buildEmployerTaxPaymentPlan({
      imssEmployerCents: 450_000,
      rcvCents: 180_000,
      infonavitEmployerCents: 150_000,
      isnCents: 90_000,
    });

    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(870_000);
    expect(credits).toBe(870_000);
    expect(lines.find(l => l.role === "PAYMENT_SOURCE")?.creditCents).toBe(870_000);
  });

  it("rejects zero-total employer tax provision submissions", () => {
    expect(() =>
      employerTaxProvisionSchema.parse({
        branchId: "00000000-0000-4000-8000-000000000001",
        year: 2026,
        month: 3,
        sourceDocumentRef: "SUA-2026-03",
        imssEmployerCents: 0,
        rcvCents: 0,
        infonavitEmployerCents: 0,
        isnCents: 0,
      }),
    ).toThrow();
  });
});
