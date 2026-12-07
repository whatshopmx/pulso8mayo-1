import { describe, expect, it } from "vitest";
import { ledgerCurrentMonthBounds, ledgerToday } from "@/components/finance/accounting-types";

describe("accounting Mexico City date bounds", () => {
  it("keeps late-evening CST dates on the last day of the month inside the Mexico City month", () => {
    // 2026-11-30 23:30 CST (UTC-6) = 2026-12-01 05:30 UTC
    const lateEveningMexico = new Date("2026-12-01T05:30:00Z");
    expect(ledgerToday(lateEveningMexico)).toBe("2026-11-30");
    expect(ledgerCurrentMonthBounds(lateEveningMexico)).toEqual({
      fromDate: "2026-11-01",
      toDate: "2026-11-30",
    });
  });

  it("handles leap year February accurately", () => {
    const leapFeb = new Date("2028-02-15T18:00:00Z");
    expect(ledgerCurrentMonthBounds(leapFeb)).toEqual({
      fromDate: "2028-02-01",
      toDate: "2028-02-29",
    });
  });
});
