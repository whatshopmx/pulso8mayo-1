import { describe, expect, it } from "vitest";
import { reconcilePayrollProjectionWithObligations } from "@/lib/services/cash-flow-horeca-rules";
import { addCalendarDays } from "@/lib/workflows/today";

describe("Cash Flow Real Payroll Obligations vs Synthetic Contract Projection", () => {
  it("groups open payroll obligations and suppresses synthetic projection on covered dates", () => {
    const res = reconcilePayrollProjectionWithObligations({
      openObligations: [
        {
          payrollRunId: "run-q1",
          periodStart: "2026-08-01",
          periodEnd: "2026-08-15",
          remainingAmountCents: 420_000,
        },
        {
          payrollRunId: "run-q1",
          periodStart: "2026-08-01",
          periodEnd: "2026-08-15",
          remainingAmountCents: 380_000,
        },
        {
          payrollRunId: "run-old",
          periodStart: "2026-07-16",
          periodEnd: "2026-07-31",
          remainingAmountCents: 250_000,
        },
      ],
      windowStart: "2026-08-05",
      windowEnd: "2026-09-03",
      addDays: addCalendarDays,
    });

    expect(res.overdueGroups).toHaveLength(1);
    expect(res.overdueGroups[0]).toMatchObject({
      payrollRunId: "run-old",
      remainingAmountCents: 250_000,
      isOverdue: true,
    });

    expect(res.inWindowGroups).toHaveLength(1);
    expect(res.inWindowGroups[0]).toMatchObject({
      payrollRunId: "run-q1",
      employeeCount: 2,
      remainingAmountCents: 800_000,
      isOverdue: false,
    });

    // Aug 15 is covered by run-q1 -> synthetic biweekly payroll must be suppressed
    expect(res.isDateCoveredByRealObligation("2026-08-15")).toBe(true);
    // Aug 30 is NOT covered yet -> synthetic projection continues for future quincena
    expect(res.isDateCoveredByRealObligation("2026-08-30")).toBe(false);
  });
});
