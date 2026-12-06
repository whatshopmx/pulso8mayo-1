/**
 * QSR-INV-05 (Task 7) — Merma de producto terminado / platillo del menú con
 * explosión automática de ingredientes vía FEFO.
 *
 * Permite registrar mermas operativas de platillos armados (devolución de
 * cliente, caída en línea, error de comanda, cortesía o consumo de personal)
 * descontando cada ingrediente hoja por FEFO en una sola transacción atómica y
 * costeando la pérdida real desde los lotes consumidos.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  recipeItems,
  recipes,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { allocateScopedBatches, type DbExecutor } from "./fefo-allocator";
import {
  buildExpandedRecipeLeavesMap,
  loadTenantUnitConversions,
} from "./recipe-cost-engine";
import { isInternalConsumption } from "@/lib/inventory/waste-labels";

const EPS = 0.00005;
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;

export const RECIPE_WASTE_ORIGIN = "recipe_waste";

export interface RecipeWasteDeduction {
  itemId: string;
  itemName: string;
  batchId: string;
  quantity: number;
  unit: string;
  unitCostCents: number;
  lineCostCents: number;
}

export interface ExplodeRecipeWasteResult {
  totalLossCents: number;
  costPerUnitCents: number;
  deductions: RecipeWasteDeduction[];
}

/**
 * Expande una receta a sus insumos hoja (con conversiones + yieldPercent +
 * sub-recetas), asigna lotes disponibles por FEFO, descuenta existencias y
 * escribe los movimientos `WASTE` (o `USAGE` si es STAFF/COURTESY) dentro de
 * la transacción `tx`. Si falta stock de cualquier ingrediente, lanza
 * `ApiError.badRequest` (`OVER_QUANTITY`) para revertir toda la operación.
 */
export async function explodeRecipeWasteWithFefo(
  tx: DbExecutor,
  params: {
    companyId: string;
    branchId: string;
    recipeId: string;
    quantity: number;
    reason: string;
    wasteId: string;
    actorId: string;
  },
): Promise<ExplodeRecipeWasteResult> {
  const [companyRecipes, companyInvItems, conversions] = await Promise.all([
    tx
      .select({
        id: recipes.id,
        baseYield: recipes.baseYield,
        unit: recipes.unit,
      })
      .from(recipes)
      .where(eq(recipes.companyId, params.companyId)),
    tx
      .select({
        id: inventoryItems.id,
        name: inventoryItems.name,
        unit: inventoryItems.unit,
        yieldPercent: inventoryItems.yieldPercent,
        averageCost: inventoryItems.averageCost,
        lastCost: inventoryItems.lastCost,
        standardCost: inventoryItems.standardCost,
      })
      .from(inventoryItems)
      .where(eq(inventoryItems.companyId, params.companyId)),
    loadTenantUnitConversions(params.companyId, tx),
  ]);

  const recipeIds = companyRecipes.map((r) => r.id);
  const companyRecipeItems =
    recipeIds.length > 0
      ? await tx
          .select({
            recipeId: recipeItems.recipeId,
            itemId: recipeItems.itemId,
            quantity: recipeItems.quantity,
            unit: recipeItems.unit,
            isSubRecipe: recipeItems.isSubRecipe,
            yieldPercent: recipeItems.yieldPercent,
          })
          .from(recipeItems)
          .where(inArray(recipeItems.recipeId, recipeIds))
      : [];

  const expandedMap = buildExpandedRecipeLeavesMap({
    recipes: companyRecipes,
    recipeItems: companyRecipeItems,
    inventoryItems: companyInvItems,
    conversions,
  });

  const leaves = expandedMap.get(params.recipeId) ?? [];
  if (leaves.length === 0) {
    throw ApiError.badRequest(
      "La receta no tiene ingredientes configurados para descontar inventario.",
      { code: "RECIPE_EMPTY" },
    );
  }

  const itemById = new Map(companyInvItems.map((i) => [i.id, i]));
  const consumoInterno = isInternalConsumption(params.reason);
  const movementType = consumoInterno ? "USAGE" : "WASTE";
  const movementReason = consumoInterno
    ? params.reason === "STAFF"
      ? "Consumo de Personal (Platillo)"
      : "Cortesía a Cliente (Platillo)"
    : `WASTE RECIPE: ${params.reason}`;

  const deductions: RecipeWasteDeduction[] = [];
  let totalLossCents = 0;

  // Orden determinista por itemId para evitar deadlocks en locks de lotes.
  const sortedLeaves = [...leaves].sort((a, b) => a.itemId.localeCompare(b.itemId));

  for (const leaf of sortedLeaves) {
    const qtyNeeded = r4(leaf.qtyPerYield * params.quantity);
    if (qtyNeeded <= EPS) continue;

    const item = itemById.get(leaf.itemId);
    const itemName = item?.name ?? "Insumo";
    const itemUnit = item?.unit ?? "UNIT";

    const plan = await allocateScopedBatches(tx, {
      companyId: params.companyId,
      branchId: params.branchId,
      itemId: leaf.itemId,
      quantity: qtyNeeded,
    });

    if (plan.shortfallQuantity > EPS) {
      throw ApiError.badRequest(
        `Stock insuficiente de "${itemName}" para descontar esta merma de receta (faltan ${r4(plan.shortfallQuantity)} ${itemUnit}).`,
        {
          code: "OVER_QUANTITY",
          itemId: leaf.itemId,
          shortfallQuantity: r4(plan.shortfallQuantity),
        },
      );
    }

    const batchIds = plan.allocations.map((a) => a.batchId);
    const batchRows =
      batchIds.length > 0
        ? await tx
            .select({
              id: inventoryBatches.id,
              currentQuantity: inventoryBatches.currentQuantity,
              unitCost: inventoryBatches.unitCost,
              status: inventoryBatches.status,
            })
            .from(inventoryBatches)
            .where(
              and(
                eq(inventoryBatches.branchId, params.branchId),
                inArray(inventoryBatches.id, batchIds),
              ),
            )
        : [];
    const batchMap = new Map(batchRows.map((b) => [b.id, b]));
    const fallbackCost = item
      ? (item.averageCost ?? item.lastCost ?? item.standardCost ?? 0)
      : 0;

    for (const allocation of plan.allocations) {
      const take = r4(allocation.quantity);
      if (take <= EPS) continue;

      const batch = batchMap.get(allocation.batchId);
      const currentQty = Number(batch?.currentQuantity ?? 0);
      const nextQty = r4(Math.max(0, currentQty - take));
      const nextStatus = nextQty <= EPS ? "DEPLETED" : (batch?.status ?? "AVAILABLE");

      await tx
        .update(inventoryBatches)
        .set({
          currentQuantity: sql`${inventoryBatches.currentQuantity} - ${take.toFixed(4)}`,
          status: nextStatus,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(inventoryBatches.id, allocation.batchId),
            eq(inventoryBatches.branchId, params.branchId),
            eq(inventoryBatches.itemId, leaf.itemId),
          ),
        );

      await tx.insert(inventoryMovements).values({
        branchId: params.branchId,
        itemId: leaf.itemId,
        batchId: allocation.batchId,
        type: movementType,
        quantityChange: (-take).toFixed(4),
        referenceId: `recipe-waste:${params.wasteId}`,
        reason: movementReason,
        performedBy: params.actorId,
        timestamp: new Date(),
      });

      const unitCostCents = batch?.unitCost ?? fallbackCost;
      const lineCostCents = Math.round(take * unitCostCents);
      totalLossCents += lineCostCents;

      deductions.push({
        itemId: leaf.itemId,
        itemName,
        batchId: allocation.batchId,
        quantity: take,
        unit: itemUnit,
        unitCostCents,
        lineCostCents,
      });
    }
  }

  const costPerUnitCents =
    params.quantity > 0 ? Math.round(totalLossCents / params.quantity) : 0;

  return {
    totalLossCents,
    costPerUnitCents,
    deductions,
  };
}
