import { describe, it, expect } from "vitest";
import {
  applyChannelPackagingToDemand,
  applyRecipeModifiersToDemand,
} from "@/lib/services/sale-modifiers-packaging";

describe("QSR-INV-07 (Tasks 12 & 13): modificadores POS y empaques por canal", () => {
  it("aplica ADD, REMOVE y REPLACE con conversión de unidades y sin demanda negativa", () => {
    const baseDemand = [
      { itemId: "item-queso", unit: "KG", quantity: 0.03 }, // 30g
      { itemId: "item-cebolla", unit: "KG", quantity: 0.02 }, // 20g
      { itemId: "item-leche-entera", unit: "L", quantity: 0.25 }, // 250ml
    ];

    const catalog = [
      { externalCode: "MOD_EXTRA_QUESO", action: "ADD" as const, itemId: "item-queso", quantity: 30, unit: "G" },
      { externalCode: "MOD_SIN_CEBOLLA", action: "REMOVE" as const, itemId: "item-cebolla", quantity: 50, unit: "G" },
      {
        externalCode: "MOD_LECHE_ALMENDRA",
        action: "REPLACE" as const,
        itemId: "item-leche-almendra",
        replaceItemId: "item-leche-entera",
        quantity: 250,
        unit: "ML",
      },
    ];

    const result = applyRecipeModifiersToDemand({
      baseDemand,
      appliedModifiers: [
        { externalCode: "MOD_EXTRA_QUESO", count: 2 }, // +60g => 90g (0.09 KG)
        { externalCode: "MOD_SIN_CEBOLLA", count: 1 }, // -50g sobre 20g => piso en 0 (se omite)
        { externalCode: "MOD_LECHE_ALMENDRA", count: 1 }, // -0.25 L entera, +0.25 L almendra
      ],
      modifierCatalog: catalog,
      itemBaseUnits: new Map([
        ["item-queso", "KG"],
        ["item-cebolla", "KG"],
        ["item-leche-entera", "L"],
        ["item-leche-almendra", "L"],
      ]),
    });

    const byId = new Map(result.map((r) => [r.itemId, r.quantity]));
    expect(byId.get("item-queso")).toBe(0.09);
    expect(byId.has("item-cebolla")).toBe(false); // nunca negativo
    expect(byId.has("item-leche-entera")).toBe(false);
    expect(byId.get("item-leche-almendra")).toBe(0.25);
  });

  it("aplica empaques de UBER (PER_ORDER + PER_RECIPE + PER_CATEGORY) y no los aplica en DINE_IN", () => {
    const baseDemand = [{ itemId: "item-carne", unit: "KG", quantity: 0.4 }];
    const rules = [
      { channel: "UBER" as const, scope: "PER_ORDER" as const, itemId: "item-bolsa-kraft", quantity: 1, unit: "UNIT" },
      { channel: "UBER" as const, scope: "PER_ORDER" as const, itemId: "item-sello-seguridad", quantity: 2, unit: "UNIT" },
      { channel: "UBER" as const, scope: "PER_RECIPE" as const, recipeId: "rec-burger", itemId: "item-caja-burger", quantity: 1, unit: "UNIT" },
      { channel: "UBER" as const, scope: "PER_CATEGORY" as const, category: "BEBIDAS", itemId: "item-portavasos", quantity: 1, unit: "UNIT" },
    ];
    const units = new Map([
      ["item-carne", "KG"],
      ["item-bolsa-kraft", "UNIT"],
      ["item-sello-seguridad", "UNIT"],
      ["item-caja-burger", "UNIT"],
      ["item-portavasos", "UNIT"],
    ]);

    const uber = applyChannelPackagingToDemand({
      baseDemand,
      channel: "UBER",
      recipeId: "rec-burger",
      category: "HAMBURGUESAS",
      quantitySold: 3,
      orderCount: 2,
      packagingRules: rules,
      itemBaseUnits: units,
    });
    const uberMap = new Map(uber.map((r) => [r.itemId, r.quantity]));
    expect(uberMap.get("item-bolsa-kraft")).toBe(2);
    expect(uberMap.get("item-sello-seguridad")).toBe(4);
    expect(uberMap.get("item-caja-burger")).toBe(3);
    expect(uberMap.has("item-portavasos")).toBe(false); // categoría distinta

    const dineIn = applyChannelPackagingToDemand({
      baseDemand,
      channel: "DINE_IN",
      recipeId: "rec-burger",
      category: "HAMBURGUESAS",
      quantitySold: 3,
      orderCount: 2,
      packagingRules: rules,
      itemBaseUnits: units,
    });
    expect(dineIn).toEqual([{ itemId: "item-carne", unit: "KG", quantity: 0.4 }]);
  });
});
