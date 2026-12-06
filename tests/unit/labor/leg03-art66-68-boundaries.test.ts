import { describe, expect, it } from "vitest";
import { LaborCalendarRulesService } from "@/lib/services/labor-calendar-rules";
import {
  LABOR_REFORM_STATUS_CATALOG,
  AGUINALDO_DAYS_VIGENTE,
} from "@/lib/company/labor-reform-status-catalog";
import { mergeCompanyLaborOverride, staticFallbackRule } from "@/lib/services/labor-rules-resolver";

describe("LEG-03 — límites Art. 66/68 por fecha efectiva y separación ley/política/iniciativa", () => {
  it("aplica la transición gradual de jornada semanal 48→46→44→42→40h según año efectivo", () => {
    expect(LaborCalendarRulesService.getRulesForYear(2026).maxWeeklyHours).toBe(48);
    expect(LaborCalendarRulesService.getRulesForYear(2027).maxWeeklyHours).toBe(46);
    expect(LaborCalendarRulesService.getRulesForYear(2028).maxWeeklyHours).toBe(44);
    expect(LaborCalendarRulesService.getRulesForYear(2029).maxWeeklyHours).toBe(42);
    expect(LaborCalendarRulesService.getRulesForYear(2030).maxWeeklyHours).toBe(40);
  });

  it("verifica límites y vecinos de Art. 66/68 (DOF 1-may-2026: 4h/día, 4 días/sem, 12h/día, 9h doble, 4h triple)", () => {
    const r2026 = LaborCalendarRulesService.getRulesForYear(2026);
    expect(r2026.maxDailySumHours).toBe(12);
    expect(r2026.maxExtraHoursPerDay).toBe(4);
    expect(r2026.maxExtraDaysPerWeek).toBe(4);
    expect(r2026.maxWeeklyDoubleOvertimeHours).toBe(9);
    expect(r2026.maxWeeklyTripleOvertimeCap).toBe(4);

    // Vecinos alrededor del tope legal (Art. 52 LFT):
    // igual al tope = aceptado, tope - 1 = aceptado, tope + 1 = rechazado.
    const law2026 = staticFallbackRule(new Date("2026-06-01T12:00:00Z"));
    expect(
      mergeCompanyLaborOverride(law2026, { maxWeeklyHours: 48, maxExtraHoursPerDay: 4 })
        .rejectedOverrideFields,
    ).toEqual([]);
    expect(
      mergeCompanyLaborOverride(law2026, { maxWeeklyHours: 47, maxExtraHoursPerDay: 3 })
        .rejectedOverrideFields,
    ).toEqual([]);
    expect(
      mergeCompanyLaborOverride(law2026, { maxWeeklyHours: 49, maxExtraHoursPerDay: 5 })
        .rejectedOverrideFields,
    ).toEqual(["maxWeeklyHours", "maxExtraHoursPerDay"]);
  });

  it("mantiene separadas ley vigente, política de empresa e iniciativas pendientes", () => {
    expect(AGUINALDO_DAYS_VIGENTE).toBe(15);

    const byKey = new Map(LABOR_REFORM_STATUS_CATALOG.map((item) => [item.key, item]));
    expect(byKey.get("JORNADA_40H_TRANSICION")?.status).toBe("LAW");
    expect(byKey.get("LEY_SILLA")?.status).toBe("LAW");
    // Ninguna iniciativa pendiente puede declararse como LAW
    for (const item of LABOR_REFORM_STATUS_CATALOG) {
      expect(["LAW", "LAW_PENDING_SECONDARY", "PENDING_LAW_APPROVAL", "PENDING_INITIATIVE", "POLICY"]).toContain(
        item.status,
      );
      expect(item.label.length).toBeGreaterThan(0);
      expect(item.basis.length).toBeGreaterThan(0);
    }
  });
});
