import { describe, expect, it } from "vitest";
import { format } from "date-fns";
import { parseCivilDate, toDisplayDate, formatDateMX, formatDateTimeMX } from "@/lib/business-date";

describe("parseCivilDate", () => {
  it.each(["2026-10-22", "2026-01-01", "2026-12-31"])(
    "conserva el día civil %s sin desplazarlo por la zona horaria",
    (iso) => {
      const date = parseCivilDate(iso);
      expect(format(date, "yyyy-MM-dd")).toBe(iso);
      expect(date.getFullYear()).toBe(Number(iso.slice(0, 4)));
      expect(date.getMonth() + 1).toBe(Number(iso.slice(5, 7)));
      expect(date.getDate()).toBe(Number(iso.slice(8, 10)));
    }
  );

  it("usa mediodía para que ningún cambio de offset cruce el día", () => {
    expect(parseCivilDate("2026-10-28").getHours()).toBe(12);
  });
});

describe("fechas para visualización", () => {
  it.each(["2026-03-05", "2024-02-29", "2026-01-01", "2026-12-31"])(
    "conserva %s al mostrar una fecha civil",
    iso => {
      expect(format(toDisplayDate(iso), "yyyy-MM-dd")).toBe(iso);
      expect(formatDateMX(iso)).toBe(iso.split("-").reverse().join("/"));
      expect(toDisplayDate(iso).getHours()).toBe(12);
    },
  );

  it("conserva el instante de los timestamps, Date y números", () => {
    const iso = "2026-03-05T02:30:00.000Z";
    for (const value of [iso, new Date(iso), Date.parse(iso)]) {
      expect(toDisplayDate(value).getTime()).toBe(Date.parse(iso));
      expect(formatDateMX(value)).toBe("04/03/2026");
    }
    expect(formatDateTimeMX(iso)).toContain("04/03/2026");
  });

  it("usa el fallback para datos ausentes o inválidos", () => {
    for (const value of [null, undefined, "", "sin fecha"]) {
      expect(formatDateMX(value, "—")).toBe("—");
      expect(formatDateTimeMX(value, "—")).toBe("—");
    }
  });
});
