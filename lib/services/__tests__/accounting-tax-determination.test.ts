import { describe, expect, it } from "vitest";
import {
  classifyFiscalAccountBucket,
  computeTaxDeterminationFromRows,
} from "@/lib/services/accounting/tax-determination-service";

describe("Mexican monthly tax determination (IVA & Retenciones)", () => {
  it("computes IVA a cargo, pending bridge balances, and withholdings payable from POSTED ledger rows", () => {
    const report = computeTaxDeterminationFromRows(
      [
        {
          accountId: "a1",
          code: "208.01",
          name: "IVA trasladado cobrado",
          satGroupCode: "208.01",
          ruleRoles: ["SALES_TAX_COLLECTED"],
          periodDebitCents: 0,
          periodCreditCents: 320_000,
          closingDebitCents: 0,
          closingCreditCents: 320_000,
        },
        {
          accountId: "a2",
          code: "118.01",
          name: "IVA acreditable pagado",
          satGroupCode: "118.01",
          ruleRoles: ["RECOVERABLE_TAX_PAID"],
          periodDebitCents: 180_000,
          periodCreditCents: 0,
          closingDebitCents: 180_000,
          closingCreditCents: 0,
        },
        {
          accountId: "a3",
          code: "209.01",
          name: "IVA trasladado no cobrado",
          satGroupCode: "209.01",
          ruleRoles: ["SALES_TAX_PENDING"],
          periodDebitCents: 100_000,
          periodCreditCents: 150_000,
          closingDebitCents: 100_000,
          closingCreditCents: 150_000,
        },
        {
          accountId: "a4",
          code: "119.01",
          name: "IVA por acreditar",
          satGroupCode: "119.01",
          ruleRoles: ["RECOVERABLE_TAX_PENDING"],
          periodDebitCents: 200_000,
          periodCreditCents: 180_000,
          closingDebitCents: 200_000,
          closingCreditCents: 180_000,
        },
        {
          accountId: "a5",
          code: "216.01",
          name: "ISR retenido sueldos",
          satGroupCode: "216.01",
          ruleRoles: ["PAYROLL_ISR_WITHHELD"],
          periodDebitCents: 0,
          periodCreditCents: 95_000,
          closingDebitCents: 0,
          closingCreditCents: 95_000,
        },
        {
          accountId: "a6",
          code: "216.03",
          name: "ISR retenido arrendamiento",
          satGroupCode: "216.03",
          ruleRoles: [],
          periodDebitCents: 0,
          periodCreditCents: 100_000,
          closingDebitCents: 0,
          closingCreditCents: 100_000,
        },
        {
          accountId: "a7",
          code: "216.04",
          name: "IVA retenido",
          satGroupCode: "216.10",
          ruleRoles: ["IVA_WITHHELD_PAYABLE"],
          periodDebitCents: 0,
          periodCreditCents: 106_667,
          closingDebitCents: 0,
          closingCreditCents: 106_667,
        },
      ],
      { fromDate: "2026-03-01", toDate: "2026-03-31", branchId: null, branchName: null },
    );

    expect(report.iva.trasladadoCobradoCents).toBe(320_000);
    expect(report.iva.acreditablePagadoCents).toBe(180_000);
    expect(report.iva.netoCents).toBe(140_000);
    expect(report.iva.status).toBe("A_CARGO");
    expect(report.puentes.ivaTrasladadoNoCobradoCents).toBe(50_000);
    expect(report.puentes.ivaPorAcreditarCents).toBe(20_000);
    expect(report.retenciones.isrSueldosCents).toBe(95_000);
    expect(report.retenciones.isrArrendamientoCents).toBe(100_000);
    expect(report.retenciones.ivaRetenidoCents).toBe(106_667);
    expect(report.retenciones.totalPorEnterarCents).toBe(301_667);
  });

  it("detects IVA a favor when creditable VAT exceeds collected VAT and classifies via rule roles when satGroupCode is null", () => {
    expect(classifyFiscalAccountBucket(null, ["RECOVERABLE_TAX_PAID"])).toBe("IVA_ACREDITABLE_PAGADO");
    expect(classifyFiscalAccountBucket(null, ["SALES_TAX_COLLECTED"])).toBe("IVA_TRASLADADO_COBRADO");

    const report = computeTaxDeterminationFromRows(
      [
        {
          accountId: "x1",
          code: "208.01",
          name: "IVA cobrado",
          satGroupCode: null,
          ruleRoles: ["SALES_TAX_COLLECTED"],
          periodDebitCents: 0,
          periodCreditCents: 100_000,
          closingDebitCents: 0,
          closingCreditCents: 100_000,
        },
        {
          accountId: "x2",
          code: "118.01",
          name: "IVA acreditable",
          satGroupCode: null,
          ruleRoles: ["RECOVERABLE_TAX_PAID"],
          periodDebitCents: 250_000,
          periodCreditCents: 0,
          closingDebitCents: 250_000,
          closingCreditCents: 0,
        },
      ],
      { fromDate: "2026-03-01", toDate: "2026-03-31", branchId: null, branchName: null },
    );

    expect(report.iva.netoCents).toBe(-150_000);
    expect(report.iva.status).toBe("A_FAVOR");
  });
});
