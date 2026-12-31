import { describe, expect, it } from "vitest";
import {
  computeSuggestedOrderQty,
  resolveEffectiveParLevel,
} from "@/lib/services/branch-par-config-service";

describe("QSR Slice 1 — Par Levels por día de la semana (martes vs viernes)", () => {
  const config = {
    minLevel: 10,
    maxLevel: 40,
    parLevel: 20,
    parByDay: {
      tue: 18,
      fri: 35,
      sat: 38,
    },
  };

  it("resuelve el Par Level específico del día y cae al parLevel estático si el día no tiene override", () => {
    expect(resolveEffectiveParLevel(config, "tue")).toBe(18);
    expect(resolveEffectiveParLevel(config, 2)).toBe(18); // Martes = 2
    expect(resolveEffectiveParLevel(config, "fri")).toBe(35);
    expect(resolveEffectiveParLevel(config, 5)).toBe(35); // Viernes = 5
    expect(resolveEffectiveParLevel(config, "wed")).toBe(20); // Fallback a parLevel
  });

  it("calcula el pedido sugerido como diferencia contra el Par Level del día siguiente (nunca negativo)", () => {
    // Existencia actual = 14 kg: para martes (par 18) pide 4 kg; para viernes (par 35) pide 21 kg
    expect(computeSuggestedOrderQty(config, 14, "tue")).toBe(4);
    expect(computeSuggestedOrderQty(config, 14, "fri")).toBe(21);
    // Si ya excede el par level del día, pide 0
    expect(computeSuggestedOrderQty(config, 25, "tue")).toBe(0);
  });

  it("mantiene retrocompatibilidad cuando parByDay es null", () => {
    const legacy = { minLevel: 10, maxLevel: 30, parLevel: null, parByDay: null };
    expect(resolveEffectiveParLevel(legacy, "fri")).toBe(30);
    expect(computeSuggestedOrderQty({ minLevel: 10, maxLevel: null, parLevel: null, parByDay: null }, 6, "fri")).toBe(4);
  });
});
