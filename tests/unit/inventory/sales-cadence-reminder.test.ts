import { describe, it, expect } from "vitest";
import {
  computeCadenceWindow,
  resolveSalesMixCadence,
  shouldSendCadenceReminder,
} from "@/lib/inventory/sales-cadence";

describe("QSR-INV-08 (Task 14a): cadencia configurable de cortes POS", () => {
  it("resolveSalesMixCadence conserva DAILY por defecto y respeta valores válidos", () => {
    expect(resolveSalesMixCadence(undefined)).toBe("DAILY");
    expect(resolveSalesMixCadence(null)).toBe("DAILY");
    expect(resolveSalesMixCadence("UNKNOWN")).toBe("DAILY");
    expect(resolveSalesMixCadence("WEEKLY")).toBe("WEEKLY");
    expect(resolveSalesMixCadence("BIWEEKLY")).toBe("BIWEEKLY");
    expect(resolveSalesMixCadence("MONTHLY")).toBe("MONTHLY");
  });

  it("computeCadenceWindow calcula ventanas exactas DAILY, WEEKLY, BIWEEKLY y MONTHLY", () => {
    // Miércoles 2026-11-11
    const wed = new Date("2026-11-11T15:00:00.000Z");
    expect(computeCadenceWindow("DAILY", wed)).toMatchObject({
      periodKey: "2026-11-11",
      startDate: "2026-11-11",
      endDate: "2026-11-11",
    });
    expect(computeCadenceWindow("WEEKLY", wed)).toMatchObject({
      periodKey: "W-2026-11-09",
      startDate: "2026-11-09",
      endDate: "2026-11-15",
    });
    expect(computeCadenceWindow("BIWEEKLY", wed)).toMatchObject({
      periodKey: "Q1-2026-11",
      startDate: "2026-11-01",
      endDate: "2026-11-15",
    });
    expect(computeCadenceWindow("MONTHLY", wed)).toMatchObject({
      periodKey: "M-2026-11",
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });

    // Segunda quincena: 2026-11-20
    expect(computeCadenceWindow("BIWEEKLY", new Date("2026-11-20T12:00:00.000Z"))).toMatchObject({
      periodKey: "Q2-2026-11",
      startDate: "2026-11-16",
      endDate: "2026-11-30",
    });
  });

  it("shouldSendCadenceReminder evita spam en días intermedios y respeta corte existente", () => {
    const wed = new Date("2026-11-11T15:00:00.000Z"); // miércoles
    const sun = new Date("2026-11-15T15:00:00.000Z"); // domingo 15
    const endOfMonth = new Date("2026-11-30T15:00:00.000Z");

    expect(shouldSendCadenceReminder("DAILY", wed, false)).toBe(true);
    expect(shouldSendCadenceReminder("DAILY", wed, true)).toBe(false);

    expect(shouldSendCadenceReminder("WEEKLY", wed, false)).toBe(false);
    expect(shouldSendCadenceReminder("WEEKLY", sun, false)).toBe(true);
    expect(shouldSendCadenceReminder("WEEKLY", sun, true)).toBe(false);

    expect(shouldSendCadenceReminder("BIWEEKLY", wed, false)).toBe(false);
    expect(shouldSendCadenceReminder("BIWEEKLY", sun, false)).toBe(true); // día 15

    expect(shouldSendCadenceReminder("MONTHLY", wed, false)).toBe(false);
    expect(shouldSendCadenceReminder("MONTHLY", endOfMonth, false)).toBe(true);
  });
});
