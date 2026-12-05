import { describe, it, expect } from "vitest";
import {
  computeIngredientLineCost,
  resolveEffectiveYieldPercent,
  resolveUnitConversionFactor,
} from "@/lib/services/recipe-cost-engine";

describe("INV-REM-05: motor único de costeo de recetas (unidades + yieldPercent)", () => {
  it("convierte 250 G a KG sobre un insumo de $200/kg -> $50.00 (5000 centavos)", () => {
    const res = computeIngredientLineCost({
      quantity: 250,
      lineUnit: "G",
      itemUnit: "KG",
      unitCostCents: 20000,
    });

    expect(res.missingConversion).toBe(false);
    expect(res.convertedQty).toBeCloseTo(0.25, 6);
    expect(res.lineTotalCents).toBe(5000);
  });

  it("aplica yieldPercent = 80 dividiendo por 0.80 (factor 1.25x)", () => {
    const res = computeIngredientLineCost({
      quantity: 200,
      lineUnit: "GR",
      itemUnit: "KG",
      unitCostCents: 20000,
      lineYieldPercent: 100,
      itemYieldPercent: 80,
    });

    expect(res.effectiveYieldPercent).toBe(80);
    expect(res.grossQty).toBeCloseTo(0.25, 6);
    expect(res.lineTotalCents).toBe(5000);
  });

  it("prioriza conversión personalizada del tenant (directa e inversa)", () => {
    const conversions = [{ fromUnit: "CAJA", toUnit: "KG", factor: 10 }];

    expect(resolveUnitConversionFactor("CAJA", "KG", conversions)).toEqual({
      factor: 10,
      missingConversion: false,
    });
    expect(resolveUnitConversionFactor("KG", "CAJA", conversions)).toEqual({
      factor: 0.1,
      missingConversion: false,
    });
  });

  it("marca missingConversion cuando no existe conversión entre unidades incompatibles", () => {
    const res = computeIngredientLineCost({
      quantity: 2,
      lineUnit: "BOLSA",
      itemUnit: "KG",
      unitCostCents: 10000,
    });
    expect(res.missingConversion).toBe(true);
    expect(res.lineTotalCents).toBe(20000);
  });

  it("respeta override de rendimiento de la línea sobre el rendimiento del insumo", () => {
    expect(resolveEffectiveYieldPercent(75, 85)).toBe(75);
    expect(resolveEffectiveYieldPercent(100, 85)).toBe(85);
    expect(resolveEffectiveYieldPercent(null, null)).toBe(100);
  });
});
