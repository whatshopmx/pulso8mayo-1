import { describe, expect, it } from "vitest";
import {
  computeSnapshotPeriod,
  isLastDayOfMonthInTz,
} from "@/lib/inngest/functions/cron-kpi-snapshots";

describe("cron-kpi-snapshots period & last-day-of-month logic (P0-3)", () => {
  describe("isLastDayOfMonthInTz", () => {
    it("returns true only on the actual last civil day in America/Mexico_City", () => {
      // 21:00 CDMX on May 31 = 03:00 UTC on June 1
      expect(isLastDayOfMonthInTz(new Date("2026-06-01T03:00:00Z"))).toBe(true);
      // 21:00 CDMX on May 28, 29, 30 -> must be false (no duplicate snapshots)
      expect(isLastDayOfMonthInTz(new Date("2026-05-29T03:00:00Z"))).toBe(false);
      expect(isLastDayOfMonthInTz(new Date("2026-05-30T03:00:00Z"))).toBe(false);
      expect(isLastDayOfMonthInTz(new Date("2026-05-31T03:00:00Z"))).toBe(false);
    });

    it("handles 30-day months and leap vs non-leap February", () => {
      // April 30 at 21:00 CDMX = May 1 03:00 UTC
      expect(isLastDayOfMonthInTz(new Date("2026-05-01T03:00:00Z"))).toBe(true);
      // Feb 28 2026 (non-leap) at 21:00 CDMX = Mar 1 03:00 UTC
      expect(isLastDayOfMonthInTz(new Date("2026-03-01T03:00:00Z"))).toBe(true);
      // Feb 28 2028 (leap) at 21:00 CDMX = Feb 29 03:00 UTC -> NOT last day
      expect(isLastDayOfMonthInTz(new Date("2028-02-29T03:00:00Z"))).toBe(false);
      // Feb 29 2028 (leap) at 21:00 CDMX = Mar 1 03:00 UTC -> last day
      expect(isLastDayOfMonthInTz(new Date("2028-03-01T03:00:00Z"))).toBe(true);
    });
  });

  describe("computeSnapshotPeriod", () => {
    it("computes WEEKLY periodEnd correctly across a month boundary", () => {
      // Thursday, April 2, 2026 -> week is Mon Mar 30 to Sun Apr 5, 2026
      const now = new Date(2026, 3, 2, 15, 0, 0);
      const { periodStart, periodEnd } = computeSnapshotPeriod("WEEKLY", now);

      expect(periodStart.getFullYear()).toBe(2026);
      expect(periodStart.getMonth()).toBe(2); // March
      expect(periodStart.getDate()).toBe(30);

      expect(periodEnd.getFullYear()).toBe(2026);
      expect(periodEnd.getMonth()).toBe(3); // April (NOT May!)
      expect(periodEnd.getDate()).toBe(5);
      expect(periodEnd.getHours()).toBe(23);
    });

    it("computes WEEKLY periodEnd correctly across a year boundary", () => {
      // Friday, Jan 2, 2026 -> week is Mon Dec 29, 2025 to Sun Jan 4, 2026
      const now = new Date(2026, 0, 2, 15, 0, 0);
      const { periodStart, periodEnd } = computeSnapshotPeriod("WEEKLY", now);

      expect(periodStart.getFullYear()).toBe(2025);
      expect(periodStart.getMonth()).toBe(11); // December
      expect(periodStart.getDate()).toBe(29);

      expect(periodEnd.getFullYear()).toBe(2026);
      expect(periodEnd.getMonth()).toBe(0); // January
      expect(periodEnd.getDate()).toBe(4);
    });

    it("computes MONTHLY periodStart and periodEnd accurately", () => {
      const now = new Date(2026, 1, 28, 21, 0, 0); // Feb 28, 2026
      const { periodStart, periodEnd } = computeSnapshotPeriod("MONTHLY", now);

      expect(periodStart.getDate()).toBe(1);
      expect(periodEnd.getMonth()).toBe(1);
      expect(periodEnd.getDate()).toBe(28);
    });
  });
});
