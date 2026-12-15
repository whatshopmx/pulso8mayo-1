import { describe, expect, it } from "vitest";
import { payrollPlan } from "@/lib/services/accounting/payroll-contract";
import { parsePayrollSnapshot } from "@/lib/treasury/payroll-snapshot";

describe("Mexican payroll granular deductions breakdown (ISR / IMSS / INFONAVIT / Otros + Propinas)", () => {
  it("emits balanced lines separating tips, ISR, IMSS employee, INFONAVIT and other deductions", () => {
    const lines = payrollPlan({
      kind: "RECOGNITION",
      baseSalaryCents: 1_000_000,
      holidayPayCents: 0,
      overtimePayCents: 100_000,
      aguinaldoCents: 0,
      propinasCents: 200_000,
      totalPercepcionesCents: 1_300_000,
      totalDeduccionesCents: 250_000,
      isrWithheldCents: 120_000,
      imssEmployeeCents: 35_000,
      infonavitEmployeeCents: 80_000,
      otherDeductionsCents: 15_000,
    });

    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(1_300_000);
    expect(credits).toBe(1_300_000);

    expect(lines.find(l => l.role === "PAYROLL_EXPENSE")?.debitCents).toBe(1_100_000);
    expect(lines.find(l => l.role === "TIPS_PAYABLE")?.debitCents).toBe(200_000);
    expect(lines.find(l => l.role === "PAYROLL_PAYABLE")?.creditCents).toBe(1_050_000);
    expect(lines.find(l => l.role === "PAYROLL_ISR_WITHHELD")?.creditCents).toBe(120_000);
    expect(lines.find(l => l.role === "PAYROLL_IMSS_EMPLOYEE")?.creditCents).toBe(35_000);
    expect(lines.find(l => l.role === "PAYROLL_INFONAVIT_EMPLOYEE")?.creditCents).toBe(80_000);
    expect(lines.find(l => l.role === "PAYROLL_OTHER_DEDUCTIONS")?.creditCents).toBe(15_000);
  });

  it("rejects mismatched deduction breakdown and stays backwards-compatible with legacy snapshots", () => {
    expect(() =>
      payrollPlan({
        kind: "RECOGNITION",
        baseSalaryCents: 500_000,
        holidayPayCents: 0,
        overtimePayCents: 0,
        aguinaldoCents: 0,
        propinasCents: 0,
        totalPercepcionesCents: 500_000,
        totalDeduccionesCents: 100_000,
        isrWithheldCents: 50_000,
        imssEmployeeCents: 10_000, // sums to 60k != 100k
      }),
    ).toThrow(/desglose de deducciones/);

    const legacySnapshot = parsePayrollSnapshot({
      version: 1,
      companyId: "00000000-0000-4000-8000-000000000001",
      payrollRunId: "00000000-0000-4000-8000-000000000002",
      periodStart: "2026-03-01",
      periodEnd: "2026-03-15",
      netCents: 400_000,
      receipts: [
        {
          payslipId: "00000000-0000-4000-8000-000000000003",
          employeeId: "emp-1",
          branchId: null,
          cfdiUuid: "00000000-0000-4000-8000-000000000004",
          cfdiStatus: "TIMBRADO",
          baseSalaryCents: 500_000,
          holidayPayCents: 0,
          overtimePayCents: 0,
          aguinaldoCents: 0,
          propinasCents: 0,
          totalPercepcionesCents: 500_000,
          totalDeduccionesCents: 100_000,
        },
      ],
    });
    expect(legacySnapshot.receipts[0].isrWithheldCents).toBeUndefined();
  });
});
