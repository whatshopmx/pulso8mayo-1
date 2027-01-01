import { db } from "@/lib/db";
import { inventoryItemEquivalences, unitConversions } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { resolveEffectiveYieldPercent, resolveUnitConversionFactor, type UnitConversionEdge } from "@/lib/inventory/ingredient-cost";
export * from "@/lib/inventory/ingredient-cost";

export interface RecipeGraphHeader {
  id: string;
  baseYield: string | null;
  unit: string | null;
}

export interface RecipeGraphLine {
  recipeId: string;
  itemId: string;
  quantity: string;
  unit: string | null;
  isSubRecipe: boolean;
  yieldPercent: number | null;
}

export interface RecipeGraphItem {
  id: string;
  unit: string | null;
  yieldPercent: number | null;
}

export interface ExpandedRecipeLeaf {
  itemId: string;
  qtyPerYield: number;
}

/**
 * Expande un grafo de recetas (con sub-recetas, conversiones de unidad,
 * rendimiento efectivo y guardia anti-ciclos) a su demanda plana por unidad de
 * rendimiento (`qtyPerYield`) en la unidad base de cada insumo hoja.
 */
export function buildExpandedRecipeLeavesMap(params: {
  recipes: RecipeGraphHeader[];
  recipeItems: RecipeGraphLine[];
  inventoryItems: RecipeGraphItem[];
  conversions?: UnitConversionEdge[];
}): Map<string, ExpandedRecipeLeaf[]> {
  const conversions = params.conversions ?? [];
  const recipeById = new Map(params.recipes.map((r) => [r.id, r]));
  const invById = new Map(params.inventoryItems.map((i) => [i.id, i]));
  const itemsByRecipe = new Map<string, RecipeGraphLine[]>();

  for (const line of params.recipeItems) {
    const list = itemsByRecipe.get(line.recipeId) ?? [];
    list.push(line);
    itemsByRecipe.set(line.recipeId, list);
  }

  const expanded = new Map<string, ExpandedRecipeLeaf[]>();
  const expanding = new Set<string>();

  const expand = (recipeId: string): ExpandedRecipeLeaf[] => {
    const cached = expanded.get(recipeId);
    if (cached) return cached;
    if (expanding.has(recipeId)) return [];

    expanding.add(recipeId);
    const totals = new Map<string, number>();

    try {
      const header = recipeById.get(recipeId);
      const parsedYield = header ? parseFloat(header.baseYield || "1") : 1;
      const baseYield = Number.isFinite(parsedYield) && parsedYield > 0 ? parsedYield : 1;

      for (const line of itemsByRecipe.get(recipeId) ?? []) {
        const lineQty = parseFloat(line.quantity);
        if (!Number.isFinite(lineQty) || lineQty <= 0) continue;

        const qtyPerYield = lineQty / baseYield;

        if (line.isSubRecipe) {
          const subHeader = recipeById.get(line.itemId);
          const { factor } = resolveUnitConversionFactor(line.unit, subHeader?.unit, conversions);
          const subLeaves = expand(line.itemId);
          for (const leaf of subLeaves) {
            totals.set(
              leaf.itemId,
              (totals.get(leaf.itemId) ?? 0) + leaf.qtyPerYield * qtyPerYield * factor,
            );
          }
        } else {
          const inv = invById.get(line.itemId);
          if (!inv) continue;
          const { factor } = resolveUnitConversionFactor(line.unit, inv.unit, conversions, inv.id);
          const effectiveYield = resolveEffectiveYieldPercent(line.yieldPercent, inv.yieldPercent);
          const grossQtyPerYield = (qtyPerYield * factor) / (effectiveYield / 100);
          totals.set(line.itemId, (totals.get(line.itemId) ?? 0) + grossQtyPerYield);
        }
      }
    } finally {
      expanding.delete(recipeId);
    }

    const leaves: ExpandedRecipeLeaf[] = [...totals.entries()].map(([itemId, qtyPerYield]) => ({
      itemId,
      qtyPerYield,
    }));
    expanded.set(recipeId, leaves);
    return leaves;
  };

  for (const r of params.recipes) {
    expand(r.id);
  }

  return expanded;
}

export async function loadTenantUnitConversions(
  companyId: string,
  executor: Pick<typeof db, "select"> = db,
): Promise<UnitConversionEdge[]> {
  const [rows, equivalenceRows] = await Promise.all([
    executor
      .select({
        fromUnit: unitConversions.fromUnit,
        toUnit: unitConversions.toUnit,
        factor: unitConversions.factor,
      })
      .from(unitConversions)
      .where(eq(unitConversions.companyId, companyId)),
    executor
      .select({
        itemId: inventoryItemEquivalences.itemId,
        fromUnit: inventoryItemEquivalences.fromUnit,
        toUnit: inventoryItemEquivalences.toUnit,
        factor: inventoryItemEquivalences.factor,
      })
      .from(inventoryItemEquivalences)
      .where(eq(inventoryItemEquivalences.companyId, companyId)),
  ]);

  const globalEdges: UnitConversionEdge[] = rows
    .map((r) => ({
      fromUnit: r.fromUnit,
      toUnit: r.toUnit,
      factor: Number(r.factor),
    }))
    .filter((r) => Number.isFinite(r.factor) && r.factor > 0);

  const itemEdges: UnitConversionEdge[] = equivalenceRows
    .map((r) => ({
      itemId: r.itemId,
      fromUnit: r.fromUnit,
      toUnit: r.toUnit,
      factor: Number(r.factor),
    }))
    .filter((r) => Number.isFinite(r.factor) && r.factor > 0);

  return [...globalEdges, ...itemEdges];
}
