import { describe, it, expect } from "vitest";
import { shouldCreateOutputBatch } from "@/lib/services/recipe-production";
import { createRecipeSchema, updateRecipeSchema } from "@/lib/validators/recipes";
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

  it("createRecipeSchema y updateRecipeSchema aceptan outputItemId UUID o null y rechazan formato inválido", () => {
    const validUuid = "11111111-2222-4333-8444-555555555555";
    const created = createRecipeSchema.parse({
      name: "Salsa Madre Roja",
      baseYield: 5,
      unit: "L",
      priceSelling: 0,
      outputItemId: validUuid,
      items: [],
    });
    expect(created.outputItemId).toBe(validUuid);

    const updatedNull = updateRecipeSchema.parse({
      name: "Salsa Madre Roja",
      baseYield: 5,
      unit: "L",
      priceSelling: 0,
      outputItemId: null,
      items: [],
    });
    expect(updatedNull.outputItemId).toBeNull();

    expect(() =>
      createRecipeSchema.parse({
        name: "Salsa Inválida",
        outputItemId: "no-es-uuid",
        items: [],
      }),
    ).toThrow();
  });
});
