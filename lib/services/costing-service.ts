import { db } from "@/lib/db";
import { recipes, recipeItems, inventoryItems, branches, companies } from "@/lib/db/schema";
import { eq, inArray } from "drizzle-orm";
import {
    computeIngredientLineCost,
    loadTenantUnitConversions,
    resolveUnitConversionFactor,
} from "./recipe-cost-engine";

export interface RecipeCostDetail {
    recipeId: string;
    recipeName: string;
    unitCostCents: number;
    priceSellingCents: number;
    foodCostPercent: number;
    marginPercent: number;
    items: Array<{
        itemId: string;
        itemName: string;
        quantity: number;
        unitCost: number;
        lineTotal: number;
        missingConversion?: boolean;
    }>;
}

export interface BranchCostingConfig {
    branchId: string;
    branchName: string;
    costingMethod: 'LAST_COST' | 'AVERAGE_COST';
    effectiveFrom: 'BRANCH' | 'COMPANY';
}

function normalizeCostingMethod(raw?: string | null): 'LAST_COST' | 'AVERAGE_COST' {
    return raw === 'AVERAGE_COST' ? 'AVERAGE_COST' : 'LAST_COST';
}

export class CostingService {
    static async getBranchMethod(branchId: string): Promise<'LAST_COST' | 'AVERAGE_COST'> {
        const [branch] = await db.select()
            .from(branches)
            .where(eq(branches.id, branchId));

        if (branch?.costingMethod) {
            return normalizeCostingMethod(branch.costingMethod);
        }

        const [company] = await db.select()
            .from(companies)
            .where(eq(companies.id, branch?.companyId ?? ''));

        return normalizeCostingMethod(company?.costingMethod);
    }

    static async getConfigs(companyId: string): Promise<BranchCostingConfig[]> {
        const branchList = await db.select()
            .from(branches)
            .where(eq(branches.companyId, companyId));

        const [company] = await db.select()
            .from(companies)
            .where(eq(companies.id, companyId));

        const companyMethod = normalizeCostingMethod(company?.costingMethod);

        return branchList.map(b => ({
            branchId: b.id,
            branchName: b.name,
            costingMethod: b.costingMethod ? normalizeCostingMethod(b.costingMethod) : companyMethod,
            effectiveFrom: b.costingMethod ? 'BRANCH' as const : 'COMPANY' as const,
        }));
    }

    static async updateBranchMethod(branchId: string, method: 'LAST_COST' | 'AVERAGE_COST'): Promise<void> {
        await db.update(branches)
            .set({ costingMethod: method })
            .where(eq(branches.id, branchId));
    }

    static async clearBranchMethod(branchId: string): Promise<void> {
        await db.update(branches)
            .set({ costingMethod: null })
            .where(eq(branches.id, branchId));
    }

    static async getRecipeCostDetail(
        recipeId: string,
        branchId: string
    ): Promise<RecipeCostDetail> {
        const method = await this.getBranchMethod(branchId);

        const [rootRecipe] = await db.select()
            .from(recipes)
            .where(eq(recipes.id, recipeId));

        if (!rootRecipe) throw new Error("Recipe not found");

        const [allRecipes, allLines, conversions] = await Promise.all([
            db.select({
                id: recipes.id,
                name: recipes.name,
                baseYield: recipes.baseYield,
                unit: recipes.unit,
                priceSelling: recipes.priceSelling,
            })
                .from(recipes)
                .where(eq(recipes.companyId, rootRecipe.companyId)),
            db.select({
                recipeId: recipeItems.recipeId,
                itemId: recipeItems.itemId,
                quantity: recipeItems.quantity,
                unit: recipeItems.unit,
                isSubRecipe: recipeItems.isSubRecipe,
                yieldPercent: recipeItems.yieldPercent,
            })
                .from(recipeItems)
                .innerJoin(recipes, eq(recipeItems.recipeId, recipes.id))
                .where(eq(recipes.companyId, rootRecipe.companyId)),
            loadTenantUnitConversions(rootRecipe.companyId),
        ]);

        const invIds = [...new Set(allLines.filter(l => !l.isSubRecipe).map(l => l.itemId))];
        const invRows = invIds.length === 0 ? [] : await db.select({
            id: inventoryItems.id,
            name: inventoryItems.name,
            unit: inventoryItems.unit,
            yieldPercent: inventoryItems.yieldPercent,
            averageCost: inventoryItems.averageCost,
            lastCost: inventoryItems.lastCost,
        })
            .from(inventoryItems)
            .where(inArray(inventoryItems.id, invIds));

        const recipeMap = new Map(allRecipes.map(r => [r.id, r]));
        const invMap = new Map(invRows.map(i => [i.id, i]));
        const linesByRecipe = new Map<string, typeof allLines>();
        for (const l of allLines) {
            const list = linesByRecipe.get(l.recipeId) ?? [];
            list.push(l);
            linesByRecipe.set(l.recipeId, list);
        }

        const memoCost = new Map<string, number>();
        const computeTotal = (id: string, path: Set<string>): number => {
            if (path.has(id)) return 0; // Ciclo-guardia: evita recursión infinita
            const cached = memoCost.get(id);
            if (cached !== undefined) return cached;

            path.add(id);
            let total = 0;
            for (const ri of linesByRecipe.get(id) ?? []) {
                const qty = parseFloat(ri.quantity);
                if (ri.isSubRecipe) {
                    const subCost = computeTotal(ri.itemId, path);
                    const subRecipe = recipeMap.get(ri.itemId);
                    const baseYield = subRecipe ? parseFloat(subRecipe.baseYield || "1") : 1;
                    const { factor } = resolveUnitConversionFactor(ri.unit, subRecipe?.unit, conversions);
                    const costPerUnit = baseYield > 0 ? subCost / baseYield : 0;
                    total += Math.round(qty * factor * costPerUnit);
                } else {
                    const invItem = invMap.get(ri.itemId);
                    if (!invItem) continue;
                    const unitCost = method === 'AVERAGE_COST'
                        ? (invItem.averageCost || invItem.lastCost || 0)
                        : (invItem.lastCost || 0);
                    const { lineTotalCents } = computeIngredientLineCost({
                        quantity: qty,
                        lineUnit: ri.unit,
                        itemUnit: invItem.unit,
                        unitCostCents: unitCost,
                        lineYieldPercent: ri.yieldPercent,
                        itemYieldPercent: invItem.yieldPercent,
                        conversions,
                    });
                    total += lineTotalCents;
                }
            }
            path.delete(id);
            memoCost.set(id, total);
            return total;
        };

        let totalCostCents = 0;
        const itemDetails: RecipeCostDetail["items"] = [];
        const rootPath = new Set<string>([recipeId]);

        for (const ri of linesByRecipe.get(recipeId) ?? []) {
            const qty = parseFloat(ri.quantity);

            if (ri.isSubRecipe) {
                const subRecipe = recipeMap.get(ri.itemId);
                const subCost = computeTotal(ri.itemId, rootPath);
                const baseYield = subRecipe ? parseFloat(subRecipe.baseYield || "1") : 1;
                const { factor, missingConversion } = resolveUnitConversionFactor(
                    ri.unit,
                    subRecipe?.unit,
                    conversions,
                );
                const costPerUnit = baseYield > 0 ? subCost / baseYield : 0;
                const lineTotal = Math.round(qty * factor * costPerUnit);
                totalCostCents += lineTotal;
                itemDetails.push({
                    itemId: ri.itemId,
                    itemName: subRecipe?.name ?? "Sub-receta",
                    quantity: qty,
                    unitCost: costPerUnit,
                    lineTotal,
                    ...(missingConversion ? { missingConversion: true } : {}),
                });
            } else {
                const invItem = invMap.get(ri.itemId);
                if (!invItem) continue;

                const unitCost = method === 'AVERAGE_COST'
                    ? (invItem.averageCost || invItem.lastCost || 0)
                    : (invItem.lastCost || 0);
                const { lineTotalCents, missingConversion } = computeIngredientLineCost({
                    quantity: qty,
                    lineUnit: ri.unit,
                    itemUnit: invItem.unit,
                    unitCostCents: unitCost,
                    lineYieldPercent: ri.yieldPercent,
                    itemYieldPercent: invItem.yieldPercent,
                    conversions,
                });
                totalCostCents += lineTotalCents;
                itemDetails.push({
                    itemId: ri.itemId,
                    itemName: invItem.name,
                    quantity: qty,
                    unitCost,
                    lineTotal: lineTotalCents,
                    ...(missingConversion ? { missingConversion: true } : {}),
                });
            }
        }

        const priceSelling = rootRecipe.priceSelling || 0;
        const foodCostPercent = priceSelling > 0
            ? parseFloat(((totalCostCents / priceSelling) * 100).toFixed(2))
            : 0;
        const marginPercent = parseFloat((100 - foodCostPercent).toFixed(2));

        return {
            recipeId,
            recipeName: rootRecipe.name,
            unitCostCents: totalCostCents,
            priceSellingCents: priceSelling,
            foodCostPercent,
            marginPercent,
            items: itemDetails,
        };
    }

}
