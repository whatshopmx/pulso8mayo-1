import { describe, expect, it } from "vitest";
import { equipmentCalendarRange } from "@/lib/equipment/calendar-range";
describe("Equipment calendar periods", () => {
  it("includes a distant civil month with exclusive next-day boundary", () => {
    const range = equipmentCalendarRange(new URLSearchParams("start=2028-02-01&end=2028-02-29"));
    expect(range.start.toISOString()).toBe("2028-02-01T06:00:00.000Z");
    expect(range.endExclusive.toISOString()).toBe("2028-03-01T06:00:00.000Z"); expect(range.includeOverdue).toBe(false);
  });
  it("keeps the legacy days window based on the business day", () => {
    const range = equipmentCalendarRange(new URLSearchParams("days=1"), new Date("2027-01-01T02:00:00Z"));
    expect(range.start.toISOString()).toBe("2026-12-31T06:00:00.000Z"); expect(range.includeOverdue).toBe(true);
  });
  it.each(["start=2027-01-01", "start=2027-01-02&end=2027-01-01", "start=2027-02-30&end=2027-03-01", "start=2027-01-01&end=2029-01-01", "days=-1", "days=3junk", "days=0", "start=2027-01-01&end=2027-01-02&days=3"])("rejects %s", value => {
    expect(() => equipmentCalendarRange(new URLSearchParams(value))).toThrow();
  });
});
