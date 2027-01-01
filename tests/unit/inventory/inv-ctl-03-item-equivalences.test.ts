/**
 * INV-CTL-03 — equivalencias de unidad por insumo integradas al motor de costeo:
 * - prioridad equivalencia del insumo → unit_conversions del tenant → factores estándar
 * - soporte de factor inverso
 * -computeIngredientLineCost y expansión de recetas usan la equivalencia del insumo
 * - carga batch de conversiones globales + equivalencias
 * - migración/esquema
 */
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  computeIngredientLineCost,
  resolveUnitConversionFactor,
  type UnitConversionEdge,
} from "@/lib/inventory/ingredient-cost";
import {
  buildExpandedRecipeLeavesMap,
  loadTenantUnitConversions,
} from "@/lib/services/recipe-cost-engine";

const ITEM_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ITEM_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("INV-CTL-03 — resolución de factor con equivalencias por insumo", () => {
  const conversions: UnitConversionEdge[] = [
    { fromUnit: "CAJA", toUnit: "KG", factor: 10 },
    { itemId: ITEM_A, fromUnit: "CAJA", toUnit: "KG", factor: 12.5 },
  ];

  it("la equivalencia del insumo gana sobre la conversión global del tenant", () => {
    expect(resolveUnitConversionFactor("CAJA", "KG", conversions, ITEM_A)).toEqual({
      factor: 12.5,
      missingConversion: false,
    });
  });

  it("otro insumo de la misma empresa sigue usando la conversión global", () => {
    expect(resolveUnitConversionFactor("CAJA", "KG", conversions, ITEM_B)).toEqual({
      factor: 10,
      missingConversion: false,
    });
  });

  it("sin itemId ignora equivalencias específicas y usa la global", () => {
    expect(resolveUnitConversionFactor("CAJA", "KG", conversions)).toEqual({
      factor: 10,
      missingConversion: false,
    });
  });

  it("soporta el factor inverso de la equivalencia del insumo", () => {
    const res = resolveUnitConversionFactor("KG", "CAJA", conversions, ITEM_A);
    expect(res.missingConversion).toBe(false);
    expect(res.factor).toBeCloseTo(1 / 12.5, 10);
  });

  it("sin equivalencia ni conversión global usa factores estándar e inversos", () => {
    expect(resolveUnitConversionFactor("G", "KG", [], ITEM_A)).toEqual({
      factor: 0.001,
      missingConversion: false,
    });
    expect(resolveUnitConversionFactor("KG", "G", [], ITEM_A).factor).toBe(1000);
    expect(resolveUnitConversionFactor("ML", "L", [], ITEM_A).factor).toBe(0.001);
    expect(resolveUnitConversionFactor("L", "ML", [], ITEM_A).factor).toBe(1000);
    expect(resolveUnitConversionFactor("BOLSA", "KG", conversions, ITEM_A)).toEqual({
      factor: 1,
      missingConversion: true,
    });
  });

  it("computeIngredientLineCost con itemId resuelve la equivalencia específica", () => {
    const equivalences: UnitConversionEdge[] = [
      { fromUnit: "CAJA", toUnit: "KG", factor: 10 },
      { itemId: ITEM_A, fromUnit: "CAJA", toUnit: "KG", factor: 12.5 },
    ];
    const oneBox = computeIngredientLineCost({
      quantity: 1,
      lineUnit: "CAJA",
      itemUnit: "KG",
      itemId: ITEM_A,
      unitCostCents: 20000,
      conversions: equivalences,
    });
    const directKg = computeIngredientLineCost({
      quantity: 12.5,
      lineUnit: "KG",
      itemUnit: "KG",
      itemId: ITEM_A,
      unitCostCents: 20000,
      conversions: equivalences,
    });

    expect(oneBox.convertedQty).toBeCloseTo(12.5, 6);
    expect(oneBox.lineTotalCents).toBe(250000);
    expect(oneBox.lineTotalCents).toBe(directKg.lineTotalCents);
  });
});

describe("INV-CTL-03 — expansión de recetas con equivalencias", () => {
  const recipe = {
    id: "recipe-1",
    baseYield: "1",
    unit: "PLATO",
  };

  function expandWith(lineUnit: string, quantity: string, conversions: UnitConversionEdge[]) {
    return buildExpandedRecipeLeavesMap({
      recipes: [recipe],
      recipeItems: [
        {
          recipeId: recipe.id,
          itemId: ITEM_A,
          quantity,
          unit: lineUnit,
          isSubRecipe: false,
          yieldPercent: null,
        },
      ],
      inventoryItems: [{ id: ITEM_A, unit: "KG", yieldPercent: 100 }],
      conversions,
    }).get(recipe.id)!;
  }

  it("1 CAJA con equivalencia 12.5 produce la misma demanda que 12.5 KG", () => {
    const conversions: UnitConversionEdge[] = [
      { fromUnit: "CAJA", toUnit: "KG", factor: 10 },
      { itemId: ITEM_A, fromUnit: "CAJA", toUnit: "KG", factor: 12.5 },
    ];
    const fromBox = expandWith("CAJA", "1", conversions);
    const fromKg = expandWith("KG", "12.5", conversions);

    expect(fromBox).toEqual(fromKg);
    expect(fromBox[0].qtyPerYield).toBeCloseTo(12.5, 6);
  });

  it("una receta sin equivalencias propias conserva su resultado (conversión global/estándar)", () => {
    const noConversions = expandWith("G", "250", []);
    expect(noConversions[0].qtyPerYield).toBeCloseTo(0.25, 6);

    const globalOnly = expandWith("CAJA", "2", [
      { fromUnit: "CAJA", toUnit: "KG", factor: 10 },
    ]);
    expect(globalOnly[0].qtyPerYield).toBeCloseTo(20, 6);
  });
});

describe("INV-CTL-03 — loadTenantUnitConversions carga globales y equivalencias en batch", () => {
  it("ejecuta una consulta por tabla y devuelve ambos tipos de arista", async () => {
    const selectCalls: unknown[] = [];
    const executor = {
      select: vi.fn((fields: unknown) => {
        selectCalls.push(fields);
        return {
          from: vi.fn(() => ({
            where: vi.fn(async () => {
              // La segunda consulta corresponde a inventory_item_equivalences.
              if (selectCalls.length === 1) {
                return [{ fromUnit: "CAJA", toUnit: "KG", factor: "10.000000" }];
              }
              return [
                {
                  itemId: ITEM_A,
                  fromUnit: "CAJA",
                  toUnit: "KG",
                  factor: "12.500000",
                },
              ];
            }),
          })),
        };
      }),
    };

    const edges = await loadTenantUnitConversions(
      "company-1",
      executor as unknown as Parameters<typeof loadTenantUnitConversions>[1],
    );

    expect(selectCalls).toHaveLength(2);
    expect(edges).toEqual([
      { fromUnit: "CAJA", toUnit: "KG", factor: 10 },
      { itemId: ITEM_A, fromUnit: "CAJA", toUnit: "KG", factor: 12.5 },
    ]);
  });
});

describe("INV-CTL-03 — esquema y migración", () => {
  const root = process.cwd();

  it("define la tabla con unique, check de factor y RLS de tenant", () => {
    const schema = fs.readFileSync(path.join(root, "lib/db/schema.ts"), "utf8");
    expect(schema).toContain('pgTable("inventory_item_equivalences"');
    expect(schema).toContain("inventory_item_equivalences_identity_unique");
    expect(schema).toContain("inventory_item_equivalences_factor_check");
    expect(schema).toContain("sale_inventory_equivalences_tenant");
    expect(schema).toMatch(/inventoryItemEquivalences[\s\S]*?\.enableRLS\(\)/);
  });

  it("la migración crea tabla, unique, check, RLS y está registrada en el journal", () => {
    const migration = fs.readFileSync(
      path.join(root, "drizzle/0221_inventory_item_equivalences.sql"),
      "utf8",
    );
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS public.inventory_item_equivalences");
    expect(migration).toContain("UNIQUE (company_id, item_id, from_unit, to_unit)");
    expect(migration).toContain("CHECK (factor > 0)");
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("CREATE POLICY \"sale_inventory_equivalences_tenant\"");

    const journal = JSON.parse(
      fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const entry = journal.entries.find((e) => e.tag === "0221_inventory_item_equivalences");
    expect(entry?.idx).toBe(208);

    const rollback = fs.readFileSync(
      path.join(root, "drizzle/rollback/0221_inventory_item_equivalences.sql"),
      "utf8",
    );
    expect(rollback).toContain("DROP TABLE IF EXISTS public.inventory_item_equivalences");
  });
});
