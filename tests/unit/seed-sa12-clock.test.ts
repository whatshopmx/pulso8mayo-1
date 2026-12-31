import { describe, expect, it } from "vitest";
import {
  cdmxDateOffset,
  cdmxDayOfWeek,
  cdmxTimestamp,
  createDemoContext,
  resolveTodayShiftSession,
} from "@/scripts/seed-demo-contract";

describe("SA-12 — Reloj común CDMX para workflows, turnos y ventas demo", () => {
  it("convierte fecha y hora CDMX de forma independiente a la zona del proceso", () => {
    // 06:00 CDMX = 12:00 UTC (UTC-6 permanente)
    expect(cdmxTimestamp("2026-12-01", "06:00").toISOString()).toBe("2026-12-01T12:00:00.000Z");
    // 23:30 CDMX = 05:30 UTC del día siguiente
    expect(cdmxTimestamp("2026-12-31", "23:30").toISOString()).toBe("2027-01-01T05:30:00.000Z");
  });

  it("cruza fin de mes y fin de año sin desplazar fechas civiles", () => {
    expect(cdmxDateOffset("2026-03-01", -1)).toBe("2026-02-28");
    expect(cdmxDateOffset("2027-01-01", -1)).toBe("2026-12-31");
    expect(cdmxDayOfWeek("2026-12-06")).toBe(0); // Domingo
  });

  it("a las 05:30 CDMX no crea sesiones iniciadas para turnos matutinos (07:00) ni vespertinos (15:00)", () => {
    const earlyMorning = createDemoContext("2026-12-02T11:30:00Z"); // 05:30 CDMX
    expect(earlyMorning.businessDate).toBe("2026-12-02");
    expect(resolveTodayShiftSession("2026-12-02", "07:00", "15:00", earlyMorning)).toBeNull();
    expect(resolveTodayShiftSession("2026-12-02", "15:00", "23:00", earlyMorning)).toBeNull();
  });

  it("en hora rush (14:00 CDMX) el matutino está IN_PROGRESS y el vespertino aún no arranca", () => {
    const rush = createDemoContext("2026-12-02T20:00:00Z"); // 14:00 CDMX
    const morning = resolveTodayShiftSession("2026-12-02", "07:00", "15:00", rush);
    expect(morning).not.toBeNull();
    expect(morning?.status).toBe("IN_PROGRESS");
    expect(morning?.totalWorkMinutes).toBe(420); // 7h
    expect(morning?.endedAt).toBeNull();

    expect(resolveTodayShiftSession("2026-12-02", "15:00", "23:00", rush)).toBeNull();
  });

  it("en cierre nocturno (23:30 CDMX) matutino y vespertino están COMPLETED y nunca en el futuro", () => {
    const night = createDemoContext("2026-12-03T05:30:00Z"); // 23:30 CDMX del 2-dic
    expect(night.businessDate).toBe("2026-12-02");

    const morning = resolveTodayShiftSession("2026-12-02", "07:00", "15:00", night);
    expect(morning?.status).toBe("COMPLETED");
    expect(morning?.endedAt?.getTime()).toBeLessThanOrEqual(new Date(night.now).getTime());

    const evening = resolveTodayShiftSession("2026-12-02", "15:00", "23:00", night);
    expect(evening?.status).toBe("COMPLETED");
    expect(evening?.totalWorkMinutes).toBe(480); // 8h
    expect(evening?.endedAt?.getTime()).toBeLessThanOrEqual(new Date(night.now).getTime());
  });
});
