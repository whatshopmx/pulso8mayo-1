import type { db } from "@/lib/db";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
    salesEntries, recipes, recipeItems, inventoryItems,
    inventoryBatches, inventoryWaste,
    branches, workflowInstances, workflowTemplates
} from "@/lib/db/schema";
import { eq, and, gte, lte, sql, desc } from "drizzle-orm";
import { isStoreBranch } from "@/lib/db/schema/core";
import { wasteLossEligible } from "@/lib/inventory/waste-kpi";
import { saleRevenueComplete } from "./sale-revenue-coverage";
import { ApiError } from "@/lib/api/error";

type ReportTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const STOCK_COUNT_TEMPLATE_NAME = "Conteo de Inventario";

/** Cobertura canónica del ingreso de ventas en un periodo. */
export interface RevenueCoverage {
    status: "NO_DATA" | "PARTIAL" | "COMPLETE";
    totalEntries: number;
    completeEntries: number;
}

/** Fila de venta ya proyectada con su bandera de cobertura (para el cálculo puro). */
export interface RevenueEntryInput {
    revenue: number | null;
    revenueComplete: boolean | null;
}

/**
 * Cálculo puro de cobertura: distingue subtotal reportado de total firme.
 * Un ingreso `null` no es un cero; solo cuando TODAS las entradas son completas
 * el subtotal se promociona a total. Separado del servicio para poder probarlo
 * sin DB.
 */
export function computeRevenueCoverage(entries: RevenueEntryInput[]): {
    reportedRevenueCents: number;
    revenueCents: number | null;
    coverage: RevenueCoverage;
} {
    const totalEntries = entries.length;
    const completeEntries = entries.filter((e) => e.revenueComplete === true).length;
    const reportedRevenueCents = entries.reduce((s, e) => s + (e.revenue ?? 0), 0);
    const complete = totalEntries > 0 && completeEntries === totalEntries;
    return {
        reportedRevenueCents,
        revenueCents: complete ? reportedRevenueCents : null,
        coverage: {
            status: totalEntries === 0 ? "NO_DATA" : complete ? "COMPLETE" : "PARTIAL",
            totalEntries,
            completeEntries,
        },
    };
}

/** Consolidación de coberturas: una sola sucursal parcial contamina el total. */
export function mergeCoverage(list: RevenueCoverage[]): RevenueCoverage {
    const totalEntries = list.reduce((s, c) => s + c.totalEntries, 0);
    const completeEntries = list.reduce((s, c) => s + c.completeEntries, 0);
    return {
        status: totalEntries === 0 ? "NO_DATA" : completeEntries === totalEntries ? "COMPLETE" : "PARTIAL",
        totalEntries,
        completeEntries,
    };
}

/** Porcentaje solo sobre un total firme; nunca contra un subtotal. */
export function foodCostPercentOf(cogsCents: number, revenueCents: number | null): number | null {
    return revenueCents !== null && revenueCents > 0
        ? parseFloat(((cogsCents / revenueCents) * 100).toFixed(2))
        : null;
}

export interface BranchKPI {
    branchId: string;
    branchName: string;
    /** null cuando la cobertura de ingresos no es COMPLETE (no se calcula sobre subtotal). */
    foodCostPercent: number | null;
    cogsCents: number;
    /** Subtotal conocido de ventas reportadas; no es el total si la cobertura es parcial. */
    reportedRevenueCents: number;
    /** Total del período; null cuando la cobertura no es COMPLETE. */
    revenueCents: number | null;
    revenueCoverage: RevenueCoverage;
    inventoryTurnover: number;
    stockDays: number;
    shrinkagePercent: number;
    fillRate: number;
    countAccuracy: number | null;
}

export interface ExecutiveReport {
    consolidated: BranchKPI;
    byBranch: BranchKPI[];
    period: { start: string; end: string };
}

interface RecipeCostLookup {
    yieldByRecipeId: Map<string, number>;
    itemsByRecipeId: Map<string, Array<{ itemId: string; quantity: number; isSubRecipe: boolean }>>;
    unitCostByItemId: Map<string, number>;
}

/**
 * Calcula el costo en centavos de una receta (con sub-recetas anidadas)
 * completamente en memoria a partir del catálogo precargado de la empresa.
 * Protege contra ciclos y conserva exactamente el redondeo por línea del motor.
 */
export function computeRecipeCostFromLookup(
    lookup: RecipeCostLookup,
    recipeId: string,
    quantitySold: number,
    visited: Set<string> = new Set()
): number {
    if (visited.has(recipeId)) return 0;
    const baseYield = lookup.yieldByRecipeId.get(recipeId);
    if (baseYield === undefined) return 0;

    const items = lookup.itemsByRecipeId.get(recipeId);
    if (!items || items.length === 0) return 0;

    visited.add(recipeId);
    let totalCost = 0;
    try {
        for (const item of items) {
            const qty = (item.quantity * quantitySold) / baseYield;
            if (item.isSubRecipe) {
                totalCost += computeRecipeCostFromLookup(lookup, item.itemId, qty, visited);
            } else {
                const unitCost = lookup.unitCostByItemId.get(item.itemId);
                if (unitCost === undefined) continue;
                totalCost += Math.round(qty * unitCost);
            }
        }
    } finally {
        visited.delete(recipeId);
    }
    return totalCost;
}

export class ExecutiveReportService {
    static async getReport(
        companyId: string,
        startDate: Date,
        endDate: Date,
        branchId?: string
    ): Promise<ExecutiveReport> {
        return withCompanyContext({ companyId, branchId }, async tx => {
            const rawBranchList = await tx.select({
                id: branches.id,
                name: branches.name,
                branchType: branches.branchType,
            }).from(branches)
                .where(and(eq(branches.companyId, companyId), branchId ? eq(branches.id, branchId) : undefined));
            if (branchId && rawBranchList.length === 0) throw ApiError.forbidden('Sucursal fuera de la empresa');

            // En reporte consolidado de cadena, excluir CEDIS para no diluir Food Cost de tiendas;
            // cuando se solicita una sucursal específica sí se muestra individualmente.
            const branchList = branchId ? rawBranchList : rawBranchList.filter(isStoreBranch);

            // Precarga en bloque del árbol de recetas y costos unitarios de la empresa
            // (3 consultas fijas en lugar de N+1 consultas por cada venta y cada ingrediente).
            const costLookup = await this.loadRecipeCostLookup(tx, companyId);

            const byBranch = await Promise.all(branchList.map(b =>
                this.calculateBranchKPI(tx, b, startDate, endDate, costLookup)
            ));

            const consolidated = this.consolidateKPIs(byBranch, startDate, endDate);

            return {
                consolidated,
                byBranch,
                period: { start: startDate.toISOString(), end: endDate.toISOString() },
            };
        });
    }

    private static async loadRecipeCostLookup(
        tx: ReportTransaction,
        companyId: string
    ): Promise<RecipeCostLookup> {
        const [companyRecipes, companyRecipeItems, companyItems] = await Promise.all([
            tx.select({ id: recipes.id, baseYield: recipes.baseYield })
                .from(recipes)
                .where(eq(recipes.companyId, companyId)),
            tx.select({
                recipeId: recipeItems.recipeId,
                itemId: recipeItems.itemId,
                quantity: recipeItems.quantity,
                isSubRecipe: recipeItems.isSubRecipe,
            })
                .from(recipeItems)
                .innerJoin(recipes, eq(recipeItems.recipeId, recipes.id))
                .where(eq(recipes.companyId, companyId)),
            tx.select({
                id: inventoryItems.id,
                averageCost: inventoryItems.averageCost,
                lastCost: inventoryItems.lastCost,
            })
                .from(inventoryItems)
                .where(eq(inventoryItems.companyId, companyId)),
        ]);

        const yieldByRecipeId = new Map<string, number>();
        for (const r of companyRecipes) {
            yieldByRecipeId.set(r.id, parseFloat(r.baseYield || "1") || 1);
        }

        const itemsByRecipeId = new Map<string, Array<{ itemId: string; quantity: number; isSubRecipe: boolean }>>();
        for (const line of companyRecipeItems) {
            const list = itemsByRecipeId.get(line.recipeId) ?? [];
            list.push({
                itemId: line.itemId,
                quantity: parseFloat(line.quantity),
                isSubRecipe: Boolean(line.isSubRecipe),
            });
            itemsByRecipeId.set(line.recipeId, list);
        }

        const unitCostByItemId = new Map<string, number>();
        for (const item of companyItems) {
            unitCostByItemId.set(item.id, item.averageCost || item.lastCost || 0);
        }

        return { yieldByRecipeId, itemsByRecipeId, unitCostByItemId };
    }

    private static async calculateBranchKPI(
        tx: ReportTransaction,
        branch: Pick<typeof branches.$inferSelect, 'id' | 'name'>,
        startDate: Date,
        endDate: Date,
        costLookup: RecipeCostLookup
    ): Promise<BranchKPI> {
        const [revenueData, cogsData, endStockValue, wasteTotal, fillRate, countAccuracy] = await Promise.all([
            this.calcRevenueCoverage(tx, branch.id, startDate, endDate),
            this.calcCOGS(tx, branch.id, startDate, endDate, costLookup),
            this.calcEndStockValue(tx, branch.id),
            this.calcWasteTotal(tx, branch.id, startDate, endDate),
            this.calcFillRate(tx, branch.id),
            this.calcCountAccuracy(tx, branch.id),
        ]);

        const cogsCents = cogsData.totalCostCents;
        const { reportedRevenueCents, revenueCents, coverage } = revenueData;
        const foodCostPercent = foodCostPercentOf(cogsCents, revenueCents);
        const daysInPeriod = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / 86400000));
        const avgDailyCogs = daysInPeriod > 0 ? cogsCents / daysInPeriod : 0;
        const stockDays = avgDailyCogs > 0 ? parseFloat((endStockValue / avgDailyCogs).toFixed(1)) : 0;
        const inventoryTurnover = endStockValue > 0 && cogsCents > 0
            ? parseFloat((cogsCents / endStockValue).toFixed(2))
            : 0;
        const totalConsumed = cogsCents + wasteTotal;
        const shrinkagePercent = totalConsumed > 0
            ? parseFloat(((wasteTotal / totalConsumed) * 100).toFixed(2))
            : 0;

        return {
            branchId: branch.id,
            branchName: branch.name,
            foodCostPercent,
            cogsCents,
            reportedRevenueCents,
            revenueCents,
            revenueCoverage: coverage,
            inventoryTurnover,
            stockDays,
            shrinkagePercent,
            fillRate,
            countAccuracy,
        };
    }

    private static async calcRevenueCoverage(
        tx: ReportTransaction,
        branchId: string,
        startDate: Date,
        endDate: Date
    ): Promise<{ reportedRevenueCents: number; revenueCents: number | null; coverage: RevenueCoverage }> {
        const rows = await tx.select({
            revenue: salesEntries.totalRevenue,
            revenueComplete: saleRevenueComplete,
        })
            .from(salesEntries)
            .where(and(
                eq(salesEntries.branchId, branchId),
                gte(salesEntries.saleDate, startDate),
                lte(salesEntries.saleDate, endDate),
            ));
        return computeRevenueCoverage(rows.map((r) => ({ revenue: r.revenue, revenueComplete: r.revenueComplete })));
    }

    private static async calcCOGS(
        tx: ReportTransaction,
        branchId: string,
        startDate: Date,
        endDate: Date,
        costLookup: RecipeCostLookup
    ): Promise<{ totalCostCents: number }> {
        const sales = await tx.select({ recipeId: salesEntries.recipeId, quantitySold: salesEntries.quantitySold })
            .from(salesEntries)
            .where(and(
                eq(salesEntries.branchId, branchId),
                gte(salesEntries.saleDate, startDate),
                lte(salesEntries.saleDate, endDate),
            ));

        let totalCostCents = 0;
        for (const sale of sales) {
            const qtySold = parseFloat(sale.quantitySold);
            totalCostCents += computeRecipeCostFromLookup(costLookup, sale.recipeId, qtySold);
        }

        return { totalCostCents };
    }

    private static async calcEndStockValue(tx: ReportTransaction, branchId: string): Promise<number> {
        const rows = await tx.select({
            value: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0)`,
        })
            .from(inventoryBatches)
            .where(and(
                eq(inventoryBatches.branchId, branchId),
                eq(inventoryBatches.status, 'AVAILABLE'),
                sql`${inventoryBatches.unitCost} IS NOT NULL`,
            ));
        return Number(rows[0]?.value ?? 0); // sum() SQL devuelve string
    }

    private static async calcWasteTotal(tx: ReportTransaction, branchId: string, startDate: Date, endDate: Date): Promise<number> {
        const rows = await tx.select({
            total: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
        })
            .from(inventoryWaste)
            .where(and(
                eq(inventoryWaste.branchId, branchId),
                gte(inventoryWaste.recordedAt, startDate),
                lte(inventoryWaste.recordedAt, endDate),
                // STAFF y COURTESY son consumo, no merma (OQ-1); pendientes/
                // rechazadas tampoco suman (Task 3 §8.1).
                sql`${inventoryWaste.reason} NOT IN ('STAFF', 'COURTESY')`,
                wasteLossEligible,
            ));
        return Number(rows[0]?.total ?? 0); // sum() SQL devuelve string
    }

    private static async calcFillRate(tx: ReportTransaction, branchId: string): Promise<number> {
        // El stock disponible por artículo se agrega en una subconsulta y sólo
        // después se cuenta. Hacerlo en un único nivel
        // (`count(... case when sum(...) ...)`) es un agregado anidado y Postgres
        // lo rechaza con "aggregate function calls cannot be nested".
        const perItem = tx
            .select({
                itemId: inventoryItems.id,
                minLevel: sql<number>`${inventoryItems.minLevel}`.as("min_level"),
                available: sql<number>`coalesce(sum(case when ${inventoryBatches.status} = 'AVAILABLE' then ${inventoryBatches.currentQuantity} else 0 end), 0)`.as("available"),
            })
            .from(inventoryItems)
            .leftJoin(inventoryBatches, eq(inventoryItems.id, inventoryBatches.itemId))
            .where(and(
                eq(inventoryBatches.branchId, branchId),
                eq(inventoryItems.active, true),
                sql`${inventoryItems.minLevel} > 0`,
            ))
            .groupBy(inventoryItems.id, inventoryItems.minLevel)
            .as("per_item");

        const rows = await tx
            .select({
                totalItems: sql<number>`cast(count(*) as integer)`,
                filledItems: sql<number>`cast(count(*) filter (where ${perItem.available} >= ${perItem.minLevel}) as integer)`,
            })
            .from(perItem);

        const r = rows[0];
        const total = Number(r?.totalItems ?? 0);
        const filled = Number(r?.filledItems ?? 0);
        return total > 0 ? parseFloat(((filled / total) * 100).toFixed(1)) : 100;
    }

    private static async calcCountAccuracy(tx: ReportTransaction, branchId: string): Promise<number | null> {
        const results = await tx.select({
            data: sql<any>`${workflowInstances.data}`,
        })
            .from(workflowInstances)
            .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, workflowTemplates.id))
            .where(and(
                eq(workflowInstances.branchId, branchId),
                eq(workflowTemplates.name, STOCK_COUNT_TEMPLATE_NAME),
                eq(workflowInstances.status, 'COMPLETED'),
            ))
            .orderBy(desc(workflowInstances.completedAt))
            .limit(1);

        if (results.length === 0) return null;

        const data = results[0].data as Record<string, any> || {};
        const counts = (data.results || []) as Array<{ variancePercent?: number; systemQuantity: number; physicalQuantity: number; variance: number }>;
        if (counts.length === 0) return null;

        const itemsWithinTolerance = counts.filter(c => {
            const vp = c.variancePercent ?? (c.systemQuantity > 0 ? Math.abs(c.variance) / c.systemQuantity * 100 : (c.physicalQuantity > 0 ? 100 : 0));
            return vp <= 5;
        });

        return parseFloat(((itemsWithinTolerance.length / counts.length) * 100).toFixed(1));
    }

    private static consolidateKPIs(
        branches: BranchKPI[],
        startDate: Date,
        endDate: Date
    ): BranchKPI {
        const reportedRevenueCents = branches.reduce((s, b) => s + b.reportedRevenueCents, 0);
        const totalCogs = branches.reduce((s, b) => s + b.cogsCents, 0);
        const coverage = mergeCoverage(branches.map((b) => b.revenueCoverage));
        const revenueCents = coverage.status === "COMPLETE" ? reportedRevenueCents : null;
        const foodCostPercent = foodCostPercentOf(totalCogs, revenueCents);
        const avgTurnover = branches.length > 0 ? parseFloat((branches.reduce((s, b) => s + b.inventoryTurnover, 0) / branches.length).toFixed(2)) : 0;
        const avgStockDays = branches.length > 0 ? parseFloat((branches.reduce((s, b) => s + b.stockDays, 0) / branches.length).toFixed(1)) : 0;
        const avgShrinkage = branches.length > 0 ? parseFloat((branches.reduce((s, b) => s + b.shrinkagePercent, 0) / branches.length).toFixed(2)) : 0;
        const avgFillRate = branches.length > 0 ? parseFloat((branches.reduce((s, b) => s + b.fillRate, 0) / branches.length).toFixed(1)) : 100;

        return {
            branchId: 'consolidated',
            branchName: 'Consolidado',
            foodCostPercent,
            cogsCents: totalCogs,
            reportedRevenueCents,
            revenueCents,
            revenueCoverage: coverage,
            inventoryTurnover: avgTurnover,
            stockDays: avgStockDays,
            shrinkagePercent: avgShrinkage,
            fillRate: avgFillRate,
            countAccuracy: null,
        };
    }
}
