import { describe, it, expect } from "vitest";
import { shouldCreateOutputBatch } from "@/lib/services/recipe-production";
import { recipes } from "@/lib/db/schema";

describe("INV-REM-12: lote de salida en producción de sub-recetas conectado a foodProduction", () => {
  it("declara outputItemId en el esquema de recipes", () => {
    expect(recipes.outputItemId).toBeDefined();
  });

  it("habilita lote de salida solo cuando hay outputItemId y foodProduction es COCINA_CENTRAL o MIXTO", () => {
    expect(shouldCreateOutputBatch({ outputItemId: "item-salsa", foodProduction: "COCINA_CENTRAL" })).toBe(true);
    expect(shouldCreateOutputBatch({ outputItemId: "item-salsa", foodProduction: "MIXTO" })).toBe(true);
    expect(shouldCreateOutputBatch({ outputItemId: "item-salsa", foodProduction: "IN_SITU" })).toBe(false);
    expect(shouldCreateOutputBatch({ outputItemId: null, foodProduction: "COCINA_CENTRAL" })).toBe(false);
  });
});
