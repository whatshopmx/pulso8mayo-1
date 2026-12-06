import { describe, it, expect } from "vitest";
import { computeRecipeCostFromLookup } from "@/lib/services/executive-report-service";

describe("ExecutiveReportService bulk recipe cost lookup (N+1 elimination)", () => {
  it("calcula exactamente el costo en centavos con sub-recetas anidadas y rendimiento", () => {
    const lookup = {
      yieldByRecipeId: new Map([
        ["r-salsa", 2], // 2 L de salsa
        ["r-taco", 1],  // 1 orden
      ]),
      itemsByRecipeId: new Map([
        [
          "r-salsa",
          [
            { itemId: "item-tomate", quantity: 1, isSubRecipe: false },  // 1 kg * 2800 = 2800
            { itemId: "item-cebolla", quantity: 0.5, isSubRecipe: false }, // 0.5 kg * 1800 = 900
          ],
        ],
        [
          "r-taco",
          [
            { itemId: "r-salsa", quantity: 0.4, isSubRecipe: true },      // 0.4 / 2 * (2800 + 900) = 740
            { itemId: "item-carne", quantity: 0.25, isSubRecipe: false }, // 0.25 * 19500 = 4875
          ],
        ],
      ]),
      unitCostByItemId: new Map([
        ["item-tomate", 2800],
        ["item-cebolla", 1800],
        ["item-carne", 19500],
      ]),
    };

    // 1 orden: 740 + 4875 = 5615 centavos
    expect(computeRecipeCostFromLookup(lookup, "r-taco", 1)).toBe(5615);

    // 10 órdenes: (1 * 4 / 2) * 2800 = 5600, (0.5 * 4 / 2) * 1800 = 1800, (0.25 * 10) * 19500 = 48750 -> 56150
    expect(computeRecipeCostFromLookup(lookup, "r-taco", 10)).toBe(56150);
  });

  it("corta ciclos de sub-recetas sin recursión infinita y tolera recetas/insumos faltantes", () => {
    const lookup = {
      yieldByRecipeId: new Map([
        ["r-a", 1],
        ["r-b", 1],
      ]),
      itemsByRecipeId: new Map([
        ["r-a", [{ itemId: "r-b", quantity: 1, isSubRecipe: true }, { itemId: "item-x", quantity: 2, isSubRecipe: false }]],
        ["r-b", [{ itemId: "r-a", quantity: 1, isSubRecipe: true }, { itemId: "item-missing", quantity: 1, isSubRecipe: false }]],
      ]),
      unitCostByItemId: new Map([["item-x", 500]]),
    };

    expect(computeRecipeCostFromLookup(lookup, "r-a", 1)).toBe(1000);
    expect(computeRecipeCostFromLookup(lookup, "r-unknown", 5)).toBe(0);
  });
});
