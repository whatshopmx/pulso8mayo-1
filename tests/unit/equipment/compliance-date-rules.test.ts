import { describe, expect, it } from "vitest";
import { nextComplianceServiceDate } from "@/lib/services/compliance-service-date-rules";
describe("Compliance renewal dates", () => {
  it.each([
    ["DAILY", "2027-02-01"], ["WEEKLY", "2027-02-07"], ["BIWEEKLY", "2027-02-14"],
    ["MONTHLY", "2027-02-28"], ["BIMONTHLY", "2027-03-31"], ["QUARTERLY", "2027-04-30"],
    ["SEMIANNUAL", "2027-07-31"], ["ANNUAL", "2028-01-31"], ["CUSTOM", "2027-02-03"],
  ])("handles %s from a month end", (frequency, day) => {
    expect(nextComplianceServiceDate(new Date("2027-01-31T20:00:00Z"), frequency, 3).toISOString()).toBe(`${day}T06:00:00.000Z`);
  });
  it("uses the business day at UTC midnight and clamps leap years", () => {
    expect(nextComplianceServiceDate(new Date("2028-03-01T02:00:00Z"), "ANNUAL").toISOString()).toBe("2029-02-28T06:00:00.000Z");
  });
  it.each([0, -1, 1.5, 3651, null])("rejects invalid custom days %s", days => {
    expect(() => nextComplianceServiceDate(new Date(), "CUSTOM", days)).toThrow();
  });
});
