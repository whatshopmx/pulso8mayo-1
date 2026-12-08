import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { clasificarJornadaLFT, evaluarTurno } from "@/lib/labor/shift-rules";

describe("MX shift timezones, LFT Art. 61 rules, overnight overlap & SQL fix (Task 18)", () => {
  it("classifies DIURNA (8h), MIXTA (7.5h), and NOCTURNA (7h) per LFT Art. 61", () => {
    expect(clasificarJornadaLFT("08:00", "16:00")).toMatchObject({
      tipo: "DIURNA",
      maxDailyMinutes: 480,
    });
    expect(clasificarJornadaLFT("15:00", "22:30")).toMatchObject({
      tipo: "MIXTA",
      maxDailyMinutes: 450,
    });
    expect(clasificarJornadaLFT("22:00", "05:00")).toMatchObject({
      tipo: "NOCTURNA",
      maxDailyMinutes: 420,
    });
    // Mixta with >= 3.5h night hours (18:00 -> 01:30 has 5.5h night) is NOCTURNA (7h max)
    expect(clasificarJornadaLFT("18:00", "01:30")).toMatchObject({
      tipo: "NOCTURNA",
      maxDailyMinutes: 420,
    });
  });

  it("blocks 8h nocturnal shift (>7h LFT limit) and allows 7h nocturnal shift", () => {
    const validNight = evaluarTurno({
      id: "s1",
      userId: "u1",
      shiftDate: "2026-12-08",
      startTime: "22:00",
      endTime: "05:00",
    });
    expect(validNight.valido).toBe(true);

    const invalidNight = evaluarTurno({
      id: "s2",
      userId: "u1",
      shiftDate: "2026-12-08",
      startTime: "22:00",
      endTime: "06:00",
    });
    expect(invalidNight.valido).toBe(false);
    expect(invalidNight.errores.some((e) => e.regla === "MAX_DAILY_HOURS")).toBe(true);
  });

  it("detects overlap across midnight between overnight shift on day D and early shift on day D+1", () => {
    const res = evaluarTurno(
      {
        id: "s-next",
        userId: "u1",
        shiftDate: "2026-12-09",
        startTime: "03:00",
        endTime: "08:00",
      },
      [
        {
          id: "s-night",
          userId: "u1",
          shiftDate: "2026-12-08",
          startTime: "22:00",
          endTime: "05:00",
        },
      ]
    );
    expect(res.valido).toBe(false);
    expect(res.errores.some((e) => e.regla === "SHIFT_OVERLAP")).toBe(true);
  });

  it("shift-service uses America/Mexico_City and shift-service-extended uses parameterized inArray", () => {
    const shiftSvc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/shift-service.ts"),
      "utf8"
    );
    expect(shiftSvc).toContain("America/Mexico_City");

    const shiftExt = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/shift-service-extended.ts"),
      "utf8"
    );
    expect(shiftExt).toContain("inArray(plannedShifts.status, filters.status)");
    expect(shiftExt).not.toContain("statusPlaceholders");
  });
});
