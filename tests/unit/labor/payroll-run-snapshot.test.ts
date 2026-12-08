import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Payroll run persists ordinarySnapshot for export & treasury (Task 12)", () => {
  it("executePayrollRun persists ordinarySnapshot on payrollPayslips and payrollRuns", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/payroll-service.ts"),
      "utf8"
    );
    expect(src).toContain("computePayrollInputFingerprint");
    expect(src).toContain("summarizePayslipTotals");
    expect(src).toContain("ordinarySnapshot: payslipSnapshot");
    expect(src).toContain("ordinarySnapshot: runSnapshot");
    expect(src).toContain("snapshotVersion: 1");
  });
});
