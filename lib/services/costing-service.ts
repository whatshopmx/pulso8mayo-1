import { db } from "@/lib/db";
import { recipes, recipeItems, inventoryItems, branches, companies, configChangeLogs, users } from "@/lib/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { ApiError } from "@/lib/api/error";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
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

    private static async writeBranchCostingMethod(
        companyId: string,
        branchId: string,
        nextMethod: 'LAST_COST' | 'AVERAGE_COST' | null,
        author: { actorId: string; reason: string }
    ): Promise<{ changed: boolean; costingMethod: 'LAST_COST' | 'AVERAGE_COST' | null }> {
        const parsedReason = configChangeReasonSchema.safeParse(author?.reason);
        if (!parsedReason.success) {
            throw ApiError.badRequest(parsedReason.error.issues[0]?.message || "Motivo del cambio inválido.");
        }
        const actorId = author?.actorId?.trim();
        if (!actorId) {
            throw ApiError.badRequest("Falta el autor del cambio.");
        }
        const normalizedBranchId = branchId.trim().toLowerCase();

        return withCompanyContext({ companyId, actorId }, async (tx) => {
            const [company] = await tx
                .select({ id: companies.id })
                .from(companies)
                .where(eq(companies.id, companyId))
                .for("update");
            if (!company) {
                throw ApiError.notFound("Empresa no encontrada.");
            }

            const [actor] = await tx
                .select({ id: users.id })
                .from(users)
                .where(and(eq(users.id, actorId), eq(users.companyId, companyId)))
                .for("share");
            if (!actor) {
                throw ApiError.forbidden("El autor no pertenece a esta empresa.");
            }

            const [previous] = await tx
                .select({
                    id: branches.id,
                    name: branches.name,
                    costingMethod: branches.costingMethod,
                })
                .from(branches)
                .where(and(eq(branches.id, normalizedBranchId), eq(branches.companyId, companyId)))
                .for("update");
            if (!previous) {
                throw ApiError.notFound("Sucursal no encontrada.");
            }

            const previousMethod = previous.costingMethod ?? null;
            if (previousMethod === nextMethod) {
                return { changed: false, costingMethod: nextMethod };
            }

            await tx
                .update(branches)
                .set({ costingMethod: nextMethod })
                .where(and(eq(branches.id, previous.id), eq(branches.companyId, companyId)));

            await tx.insert(configChangeLogs).values({
                companyId,
                userId: actorId,
                fieldName: "branches.costingMethod",
                oldValue: {
                    branchId: previous.id,
                    branchName: previous.name,
                    costingMethod: previousMethod,
                },
                newValue: {
                    branchId: previous.id,
                    branchName: previous.name,
                    costingMethod: nextMethod,
                },
                reason: parsedReason.data,
                performedAt: sql`clock_timestamp()`,
            });

            return { changed: true, costingMethod: nextMethod };
        });
    }

    static async updateBranchMethod(
        companyId: string,
        branchId: string,
        method: 'LAST_COST' | 'AVERAGE_COST',
        author: { actorId: string; reason: string }
    ): Promise<{ changed: boolean; costingMethod: 'LAST_COST' | 'AVERAGE_COST' | null }> {
        return this.writeBranchCostingMethod(companyId, branchId, method, author);
    }

    static async clearBranchMethod(
        companyId: string,
        branchId: string,
        author: { actorId: string; reason: string }
    ): Promise<{ changed: boolean; costingMethod: 'LAST_COST' | 'AVERAGE_COST' | null }> {
        return this.writeBranchCostingMethod(companyId, branchId, null, author);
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
                        itemId: ri.itemId,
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
                    itemId: ri.itemId,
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
