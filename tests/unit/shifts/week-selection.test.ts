import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { useWeeklySchedule } from "@/hooks/use-weekly-schedule";
import type { Shift } from "@/lib/types/shifts";
import { shiftCompleto } from "../../fixtures/tenant-isolation";

function renderWeekSelection(shifts: Shift[], includeCancelled = false) {
  function Probe() {
    const schedule = useWeeklySchedule(new Date(2026, 11, 7));
    return schedule.getShiftsForWeek(shifts, includeCancelled).map(shift => shift.id).join(",");
  }
  return renderToStaticMarkup(createElement(Probe)).split(",");
}

describe("weekly shift selection", () => {
  const cancelled = shiftCompleto({ id: "cancelled", shiftDate: "2026-12-09", status: "CANCELLED" });
  const published = shiftCompleto({ id: "published", shiftDate: "2026-12-09", status: "PUBLISHED" });
  const outside = shiftCompleto({ id: "outside", shiftDate: "2026-12-14", status: "CANCELLED" });

  it("can display cancelled shifts without including dates outside the active week", () => {
    expect(renderWeekSelection([cancelled, published, outside], true))
      .toEqual(["cancelled", "published"]);
  });

  it("keeps cancelled shifts out of operational schedules by default", () => {
    expect(renderWeekSelection([cancelled, published, outside]))
      .toEqual(["published"]);
  });
});
