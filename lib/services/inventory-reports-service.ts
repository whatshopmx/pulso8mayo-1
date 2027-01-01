import { db } from "@/lib/db";
import {
    inventoryItems,
    inventoryBatches,
    inventoryMovements,
    inventoryWaste,
    salesEntries,
    recipes,
    recipeItems,
    branches,
    stockCounts,
    branchInventoryParConfigs,
    unitConversions,
    inventoryItemEquivalences,
} from "@/lib/db/schema";
import { eq, and, gte, lte, gt, sql, inArray, desc } from "drizzle-orm";
import { withBranchContext, withCompanyContext } from "@/lib/db/tenant-context";
import { wasteLossEligible } from "@/lib/inventory/waste-kpi";
import {
    computeCoveragePar,
    computeReorderPoint,
    computeSafetyStock,
} from "@/lib/inventory/reorder-point";
import { saleRevenueComplete } from "./sale-revenue-coverage";
import {
    resolveEffectiveYieldPercent,
    resolveUnitConversionFactor,
} from "./recipe-cost-engine";

// ---------------------------------------------------------------------------
// Reportes operativos de inventario (usage, COGS, par level, valuation,
// waste). Cantidades `numeric(12,4)` llegan como string: se coaccionan con
// Number() antes de operar. Dinero siempre en centavos (integer), igual que
// executive-report-service.
// ---------------------------------------------------------------------------

const r4 = (n: number) => parseFloat(n.toFixed(4));
const r2 = (n: number) => parseFloat(n.toFixed(2));

export interface UsageReportRow {
    itemId: string;
    itemName: string;
    sku?: string;
    unit: string;
    beginningQty: number | null;
    receivedQty: number;
    endingQty: number | null;
    usageQty: number | null;
    unitCostCents: number;
    usageCostCents: number | null;
}

export interface UsageReport {
    branchId: string;
    period: { start: string; end: string };
    rows: UsageReportRow[];
    totalUsageCostCents: number;
}

export interface CogsReport {
    branchId: string;
    period: { start: string; end: string };
    cogsCents: number;
    /** Subtotal conocido; no representa el total cuando la cobertura es parcial. */
    reportedRevenueCents: number;
    revenueCents: number | null;
    foodCostPercent: number | null;
    revenueCoverage: { status: "NO_DATA" | "PARTIAL" | "COMPLETE"; totalEntries: number; completeEntries: number };
    byRecipe: Array<{ recipeId: string; recipeName: string; costCents: number }>;
}

export class CogsReportScopeError extends Error {
    constructor() { super("Sucursal fuera de la empresa"); this.name = "CogsReportScopeError"; }
}

export type ParStatus = "BELOW_MIN" | "BELOW_PAR" | "ABOVE_MAX" | "OK";

/** INV-CTL-05: origen del par vigente y base del recálculo sugerido. */
export type ParBasis = "MANUAL" | "COVERAGE" | "DEMAND_LEAD_TIME";

export interface ParLevelRow {
    itemId: string;
    itemName: string;
    sku?: string;
    category?: string | null;
    unit: string;
    currentStock: number;
    minLevel: number;
    maxLevel: number | null;
    avgWeeklyUsage: number;
    /** INV-CTL-04: demanda diaria promedio sobre la ventana de análisis. */
    avgDailyDemand: number;
    /** INV-CTL-04: stock de seguridad efectivo (configurado o calculado). */
    safetyStockQty: number;
    /** INV-CTL-04: punto de reorden real (demanda × lead time + safety stock). */
    reorderPoint: number;
    /** INV-CTL-05: días objetivo de cobertura configurados (null = sin recálculo). */
    targetCoverDays: number | null;
    /** INV-CTL-05: par recomendado por cobertura o el par vigente sin cobertura. */
    recommendedParLevel: number;
    /** INV-CTL-05: diferencia firmada `recommendedParLevel - parLevel` (null sin cobertura). */
    parDelta: number | null;
    /** INV-CTL-05: base del par vigente. */
    parBasis: ParBasis;
    /** INV-CTL-05: true si hay cobertura configurada y el par manual difiere del recomendado. */
    recalcSuggested: boolean;
    parLevel: number;
    suggestedOrderQty: number;
    status: ParStatus;
    /** INV-05: distingue parámetro capturado por sucursal vs valor global del catálogo. */
    configSource?: "BRANCH" | "ITEM_DEFAULT";
}

export interface ParLevelReport {
    branchId: string;
    belowParCount: number;
    rows: ParLevelRow[];
}

export interface ValuationRow {
    itemId: string;
    itemName: string;
    category: string | null;
    unit: string;
    quantityOnHand: number;
    effectiveUnitCostCents: number;
    totalValueCents: number;
    batchCount: number;
}

export interface ValuationReport {
    companyId: string;
    branchId?: string;
    asOf: string;
    totalValueCents: number;
    byCategory: Array<{ category: string; totalValueCents: number }>;
    rows: ValuationRow[];
}

export interface WasteByReasonRow {
    reason: string;
    entries: number;
    lossCents: number;
}

export interface WasteByItemRow {
    itemId: string;
    itemName: string;
    unit: string;
    entries: number;
    quantity: number;
    lossCents: number;
}

export interface WasteReport {
    branchId?: string;
    companyId: string;
    period: { start: string; end: string };
    totalLossCents: number;
    // Merma "real": excluye STAFF y COURTESY que son consumo, no pérdida
    // (misma convención que executive-report-service.calcWasteTotal).
    trueWasteLossCents: number;
    byReason: WasteByReasonRow[];
    byItem: WasteByItemRow[];
}

function itemUnitCost(item: { averageCost: number | null; lastCost: number | null; standardCost: number | null }): number {
    return item.averageCost ?? item.lastCost ?? item.standardCost ?? 0;
}

/** Receta expandida a insumos hoja: cantidad por unidad de yield. */
interface ExpandedRecipe {
    leaves: Array<{ itemId: string; qtyPerYield: number }>;
}

interface RecipeCostIndex {
    nodes: Map<string, ExpandedRecipe>;
    itemCosts: Map<string, number>;
}

export class InventoryReportsService {
    /**
     * Uso por insumo en un periodo: Inicial + Compras − Final = Uso.
     * Toma el Inicial y Final de los conteos físicos (stock_counts) y las
     * compras de los movimientos de tipo RECEIVING.
     */
    static async getUsageReport(
        branchId: string,
        startDate: Date,
        endDate: Date
    ): Promise<UsageReport> {
        // SEC-05.inventario-conteos: el reporte lee `stock_counts`, que ya tiene
        // RLS; el contexto se resuelve desde la sucursal.
        return withBranchContext(branchId, async (tx) => {
        const startStr = startDate.toISOString().split('T')[0];
        const endStr = endDate.toISOString().split('T')[0];

        const initialCounts = await tx.selectDistinctOn([stockCounts.itemId], {
            itemId: stockCounts.itemId,
            qty: stockCounts.countedQuantity
        })
        .from(stockCounts)
        .where(and(
            eq(stockCounts.branchId, branchId),
            lte(stockCounts.countDate, startStr)
        ))
        .orderBy(stockCounts.itemId, desc(stockCounts.countDate));

        const finalCounts = await tx.selectDistinctOn([stockCounts.itemId], {
            itemId: stockCounts.itemId,
            qty: stockCounts.countedQuantity
        })
        .from(stockCounts)
        .where(and(
            eq(stockCounts.branchId, branchId),
            lte(stockCounts.countDate, endStr),
            gt(stockCounts.countDate, startStr)
        ))
        .orderBy(stockCounts.itemId, desc(stockCounts.countDate));

        // INV-REM-08: flujo neto de entradas/salidas no operativas (RECEIVING + TRANSFER neto + RETURN)
        // TRANSFER entrante es positivo, TRANSFER saliente es negativo; así
        // Inicial + FlujoNeto - Final = Uso real sin inflar ni negativizar sucursales.
        const receivedRows = await tx.select({
            itemId: inventoryMovements.itemId,
            received: sql<string>`coalesce(sum(${inventoryMovements.quantityChange}), 0)`,
        })
        .from(inventoryMovements)
        .where(and(
            eq(inventoryMovements.branchId, branchId),
            gte(inventoryMovements.timestamp, startDate),
            lte(inventoryMovements.timestamp, endDate),
            inArray(inventoryMovements.type, ['RECEIVING', 'TRANSFER', 'RETURN'])
        ))
        .groupBy(inventoryMovements.itemId);

        const allItemIds = new Set([
            ...initialCounts.map(c => c.itemId),
            ...finalCounts.map(c => c.itemId),
            ...receivedRows.map(c => c.itemId)
        ]);

        if (allItemIds.size === 0) {
            return {
                branchId,
                period: { start: startDate.toISOString(), end: endDate.toISOString() },
                rows: [],
                totalUsageCostCents: 0,
            };
        }

        const items = await tx.select()
            .from(inventoryItems)
            .where(inArray(inventoryItems.id, [...allItemIds]));
        const itemMap = new Map(items.map(i => [i.id, i]));

        const initialMap = new Map(initialCounts.map(c => [c.itemId, Number(c.qty)]));
        const finalMap = new Map(finalCounts.map(c => [c.itemId, Number(c.qty)]));
        const receivedMap = new Map(receivedRows.map(c => [c.itemId, Number(c.received)]));

        const rows: UsageReportRow[] = [];
        let totalUsageCostCents = 0;

        for (const itemId of allItemIds) {
            const item = itemMap.get(itemId);
            if (!item) continue;

            const beginningQty = initialMap.has(itemId) ? initialMap.get(itemId)! : null;
            const endingQty = finalMap.has(itemId) ? finalMap.get(itemId)! : null;
            const receivedQty = receivedMap.get(itemId) ?? 0;
            
            let usageQty: number | null = null;
            let usageCostCents: number | null = null;
            const unitCostCents = itemUnitCost(item);

            if (beginningQty !== null && endingQty !== null) {
                usageQty = beginningQty + receivedQty - endingQty;
                usageCostCents = Math.round(usageQty * unitCostCents);
                totalUsageCostCents += usageCostCents;
            }

            rows.push({
                itemId: itemId,
                itemName: item.name,
                sku: item.sku || undefined,
                unit: item.unit,
                beginningQty: beginningQty !== null ? r4(beginningQty) : null,
                receivedQty: r4(receivedQty),
                endingQty: endingQty !== null ? r4(endingQty) : null,
                usageQty: usageQty !== null ? r4(usageQty) : null,
                unitCostCents,
                usageCostCents,
            });
        }

        rows.sort((a, b) => (b.usageCostCents ?? 0) - (a.usageCostCents ?? 0));

        return {
            branchId,
            period: { start: startDate.toISOString(), end: endDate.toISOString() },
            rows,
            totalUsageCostCents,
        };
        });
    }

    /**
     * COGS vía expansión de recetas sobre las ventas del periodo. Cada receta
     * se expande a insumos hoja una sola vez (mapa en memoria); después cada
     * venta sólo multiplica cantidad × costo unitario. Evita el N+1 de
     * receta/insumo por venta.
     */
    static async getCogsReport(
        companyId: string,
        branchId: string,
        startDate: Date,
        endDate: Date
    ): Promise<CogsReport> {
        return withCompanyContext({ companyId, branchId }, async (tx) => {
        const [branch] = await tx.select({ id: branches.id }).from(branches)
            .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)));
        if (!branch) throw new CogsReportScopeError();
        const sales = await tx.select({
            recipeId: salesEntries.recipeId,
            quantitySold: salesEntries.quantitySold,
            revenue: salesEntries.totalRevenue,
            revenueComplete: saleRevenueComplete,
        })
            .from(salesEntries)
            .where(and(
                eq(salesEntries.companyId, companyId),
                eq(salesEntries.branchId, branchId),
                gte(salesEntries.saleDate, startDate),
                lte(salesEntries.saleDate, endDate),
            ));

        let revenueCents = 0;
        const completeEntries = sales.filter(sale => sale.revenueComplete === true).length;
        const revenueComplete = sales.length > 0 && completeEntries === sales.length;
        let cogsCents = 0;
        let recipeNames = new Map<string, string>();
        const byRecipeMap = new Map<string, number>();

        if (sales.length > 0) {
            const [costIndex, names] = await Promise.all([
                this.buildRecipeCostIndex(tx),
                this.fetchRecipeNames(tx),
            ]);
            recipeNames = names;

            for (const sale of sales) {
                const qtySold = parseFloat(sale.quantitySold);
                revenueCents += sale.revenue ?? 0;

                const saleCost = this.costOfSale(sale.recipeId, qtySold, costIndex);
                cogsCents += saleCost;
                byRecipeMap.set(sale.recipeId, (byRecipeMap.get(sale.recipeId) ?? 0) + saleCost);
            }
        }

        return {
            branchId,
            period: { start: startDate.toISOString(), end: endDate.toISOString() },
            cogsCents: Math.round(cogsCents),
            reportedRevenueCents: revenueCents,
            revenueCents: revenueComplete ? revenueCents : null,
            foodCostPercent: revenueComplete && revenueCents > 0 ? r2((cogsCents / revenueCents) * 100) : null,
            revenueCoverage: { status: sales.length === 0 ? "NO_DATA" : revenueComplete ? "COMPLETE" : "PARTIAL", totalEntries: sales.length, completeEntries },
            byRecipe: [...byRecipeMap.entries()]
                .map(([recipeId, cost]) => ({
                    recipeId,
                    recipeName: recipeNames.get(recipeId) ?? "Receta desconocida",
                    costCents: Math.round(cost),
                }))
                .sort((a, b) => b.costCents - a.costCents),
        };
        });
    }

    private static async fetchRecipeNames(executor: Pick<typeof db, "select">): Promise<Map<string, string>> {
        const rows = await executor.select({ id: recipes.id, name: recipes.name }).from(recipes)
            .where(sql`${recipes.companyId} = current_setting('app.current_company_id')::uuid`);
        return new Map(rows.map(r => [r.id, r.name]));
    }

    /**
     * Expande cada receta (incluyendo subrecetas, con ciclo-guardia) a su lista
     * plana de insumos hoja una sola vez, junto con el costo unitario vigente
     * de cada insumo.
     */
    private static async buildRecipeCostIndex(executor: Pick<typeof db, "select">): Promise<RecipeCostIndex> {
        const [recipeHeaders, allRecipeItems, invItems, conversionRows, equivalenceRows] = await Promise.all([
            executor.select({ id: recipes.id, baseYield: recipes.baseYield, unit: recipes.unit }).from(recipes)
                .where(sql`${recipes.companyId} = current_setting('app.current_company_id')::uuid`),
            executor.select({
                recipeId: recipeItems.recipeId,
                itemId: recipeItems.itemId,
                quantity: recipeItems.quantity,
                unit: recipeItems.unit,
                isSubRecipe: recipeItems.isSubRecipe,
                yieldPercent: recipeItems.yieldPercent,
            }).from(recipeItems).where(inArray(recipeItems.recipeId,
                executor.select({ id: recipes.id }).from(recipes).where(sql`${recipes.companyId} = current_setting('app.current_company_id')::uuid`))),
            executor.select({
                id: inventoryItems.id,
                unit: inventoryItems.unit,
                yieldPercent: inventoryItems.yieldPercent,
                averageCost: inventoryItems.averageCost,
                lastCost: inventoryItems.lastCost,
                standardCost: inventoryItems.standardCost,
            }).from(inventoryItems).where(sql`${inventoryItems.companyId} = current_setting('app.current_company_id')::uuid`),
            executor.select({
                fromUnit: unitConversions.fromUnit,
                toUnit: unitConversions.toUnit,
                factor: unitConversions.factor,
            }).from(unitConversions)
                .where(sql`${unitConversions.companyId} = current_setting('app.current_company_id')::uuid`),
            executor.select({
                itemId: inventoryItemEquivalences.itemId,
                fromUnit: inventoryItemEquivalences.fromUnit,
                toUnit: inventoryItemEquivalences.toUnit,
                factor: inventoryItemEquivalences.factor,
            }).from(inventoryItemEquivalences)
                .where(sql`${inventoryItemEquivalences.companyId} = current_setting('app.current_company_id')::uuid`),
        ]);

        const conversions = [
            ...conversionRows.map(c => ({
                fromUnit: c.fromUnit,
                toUnit: c.toUnit,
                factor: Number(c.factor),
            })),
            ...equivalenceRows.map(e => ({
                itemId: e.itemId,
                fromUnit: e.fromUnit,
                toUnit: e.toUnit,
                factor: Number(e.factor),
            })),
        ].filter(c => Number.isFinite(c.factor) && c.factor > 0);
        const recipeById = new Map(recipeHeaders.map(r => [r.id, r]));
        const invById = new Map(invItems.map(i => [i.id, i]));

        const itemsByRecipe = new Map<string, typeof allRecipeItems>();
        for (const ri of allRecipeItems) {
            const list = itemsByRecipe.get(ri.recipeId) ?? [];
            list.push(ri);
            itemsByRecipe.set(ri.recipeId, list);
        }

        const nodes = new Map<string, ExpandedRecipe>();
        const expanding = new Set<string>();

        const expand = (recipeId: string): ExpandedRecipe => {
            const cached = nodes.get(recipeId);
            if (cached) return cached;

            const node: ExpandedRecipe = { leaves: [] };
            // Ciclo-guardia: una subreceta que se referencia a sí misma no
            // debe colgar el request; se devuelve vacía.
            if (expanding.has(recipeId)) return node;

            expanding.add(recipeId);
            try {
                const header = recipeById.get(recipeId);
                const baseYield = header ? (parseFloat(header.baseYield || "1") || 1) : 1;

                for (const ri of itemsByRecipe.get(recipeId) ?? []) {
                    const qtyPerYield = parseFloat(ri.quantity) / baseYield;
                    if (ri.isSubRecipe) {
                        const subHeader = recipeById.get(ri.itemId);
                        const { factor } = resolveUnitConversionFactor(ri.unit, subHeader?.unit, conversions);
                        const sub = expand(ri.itemId);
                        for (const leaf of sub.leaves) {
                            node.leaves.push({
                                itemId: leaf.itemId,
                                qtyPerYield: leaf.qtyPerYield * qtyPerYield * factor,
                            });
                        }
                    } else {
                        const inv = invById.get(ri.itemId);
                        const { factor } = resolveUnitConversionFactor(ri.unit, inv?.unit, conversions, ri.itemId);
                        const effectiveYield = resolveEffectiveYieldPercent(ri.yieldPercent, inv?.yieldPercent);
                        const grossQtyPerYield = (qtyPerYield * factor) / (effectiveYield / 100);
                        node.leaves.push({ itemId: ri.itemId, qtyPerYield: grossQtyPerYield });
                    }
                }
            } finally {
                expanding.delete(recipeId);
            }

            nodes.set(recipeId, node);
            return node;
        };

        for (const r of recipeHeaders) expand(r.id);

        return {
            nodes,
            itemCosts: new Map(invItems.map(i => [i.id, itemUnitCost(i)])),
        };
    }

    private static costOfSale(
        recipeId: string,
        qtySold: number,
        index: RecipeCostIndex
    ): number {
        const node = index.nodes.get(recipeId);
        if (!node) return 0;

        let total = 0;
        for (const leaf of node.leaves) {
            const qty = leaf.qtyPerYield * qtySold;
            total += qty * (index.itemCosts.get(leaf.itemId) ?? 0);
        }
        return total;
    }

    /**
     * Niveles par: stock actual vs objetivo. El objetivo combina el mínimo
     * configurado con el uso semanal promedio (últimas 4 semanas) escalado por
     * el lead time del proveedor: par = max(minLevel, usoSemanal × leadTime/7).
     *
     * INV-CTL-04: además calcula la demanda diaria real (sólo movimientos
     * `USAGE` negativos, rellenando días sin demanda con 0), el stock de
     * seguridad (configurado por sucursal o por fórmula z·σ·√leadTime) y el
     * punto de reorden `ROP = demandaDiaria × leadTime + safetyStock`.
     */
    static async getParLevelReport(
        branchId: string,
        options?: { weeksForAverage?: number }
    ): Promise<ParLevelReport> {
        const weeks = options?.weeksForAverage ?? 4;
        const totalDays = weeks * 7;
        const now = new Date();
        const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
        const windowStartMs = todayUtcMs - (totalDays - 1) * 86400000;
        const cutoff = new Date(windowStartMs);
        const dayKeys: string[] = [];
        for (let i = 0; i < totalDays; i++) {
            dayKeys.push(new Date(windowStartMs + i * 86400000).toISOString().slice(0, 10));
        }

        const [stockLevels, demandRows] = await Promise.all([
            db.select({
                itemId: inventoryBatches.itemId,
                totalStock: sql<string>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
            })
                .from(inventoryBatches)
                .where(and(
                    eq(inventoryBatches.branchId, branchId),
                    eq(inventoryBatches.status, 'AVAILABLE'),
                ))
                .groupBy(inventoryBatches.itemId),
            db.select({
                itemId: inventoryMovements.itemId,
                day: sql<string>`to_char(${inventoryMovements.timestamp} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
                consumed: sql<string>`coalesce(sum(-${inventoryMovements.quantityChange}), 0)`,
            })
                .from(inventoryMovements)
                .where(and(
                    eq(inventoryMovements.branchId, branchId),
                    eq(inventoryMovements.type, 'USAGE'),
                    sql`${inventoryMovements.quantityChange} < 0`,
                    gte(inventoryMovements.timestamp, cutoff),
                ))
                .groupBy(
                    inventoryMovements.itemId,
                    sql`to_char(${inventoryMovements.timestamp} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
                ),
        ]);

        // INV-05: cargar parámetros PAR / min-max por sucursal si la tabla existe.
        const branchConfigMap = new Map<string, {
            minLevel: number;
            maxLevel: number | null;
            parLevel: number | null;
            leadTimeDays: number | null;
            safetyStockQty: number | null;
            targetCoverDays: number | null;
        }>();
        try {
            const reg = await db.execute(sql`SELECT to_regclass('branch_inventory_par_configs') AS reg`);
            const regRows = (
                Array.isArray(reg)
                    ? reg
                    : ((reg as unknown as { rows?: Array<{ reg?: string | null }> }).rows ?? [])
            ) as Array<{ reg?: string | null }>;
            if (regRows[0]?.reg) {
                const branchConfigs = await db
                    .select({
                        itemId: branchInventoryParConfigs.itemId,
                        minLevel: branchInventoryParConfigs.minLevel,
                        maxLevel: branchInventoryParConfigs.maxLevel,
                        parLevel: branchInventoryParConfigs.parLevel,
                        leadTimeDays: branchInventoryParConfigs.leadTimeDays,
                        safetyStockQty: branchInventoryParConfigs.safetyStockQty,
                        targetCoverDays: branchInventoryParConfigs.targetCoverDays,
                    })
                    .from(branchInventoryParConfigs)
                    .where(eq(branchInventoryParConfigs.branchId, branchId));
                for (const cfg of branchConfigs) {
                    branchConfigMap.set(cfg.itemId, {
                        minLevel: Number(cfg.minLevel),
                        maxLevel: cfg.maxLevel !== null ? Number(cfg.maxLevel) : null,
                        parLevel: cfg.parLevel !== null ? Number(cfg.parLevel) : null,
                        leadTimeDays: cfg.leadTimeDays ?? null,
                        safetyStockQty:
                            cfg.safetyStockQty !== null && cfg.safetyStockQty !== undefined
                                ? Number(cfg.safetyStockQty)
                                : null,
                        targetCoverDays: cfg.targetCoverDays ?? null,
                    });
                }
            }
        } catch {
            // Entornos sin migración 0172 conservan el comportamiento basado en catálogo.
        }

        const itemIds = new Set([
            ...stockLevels.map(s => s.itemId),
            ...demandRows.map(u => u.itemId),
            ...branchConfigMap.keys(),
        ]);
        if (itemIds.size === 0) {
            return { branchId, belowParCount: 0, rows: [] };
        }

        const items = await db.select()
            .from(inventoryItems)
            .where(and(
                inArray(inventoryItems.id, [...itemIds]),
                eq(inventoryItems.active, true),
            ));
        const stockMap = new Map(stockLevels.map(s => [s.itemId, Number(s.totalStock)]));
        const dailyDemandMap = new Map<string, Map<string, number>>();
        for (const row of demandRows) {
            let byDay = dailyDemandMap.get(row.itemId);
            if (!byDay) {
                byDay = new Map();
                dailyDemandMap.set(row.itemId, byDay);
            }
            byDay.set(row.day, Number(row.consumed));
        }

        const rows: ParLevelRow[] = items.map(item => {
            const branchCfg = branchConfigMap.get(item.id);
            const currentStock = stockMap.get(item.id) ?? 0;
            const demandByDay = dailyDemandMap.get(item.id);
            const dailySeries = dayKeys.map((day) => {
                const qty = demandByDay?.get(day) ?? 0;
                return Number.isFinite(qty) && qty > 0 ? qty : 0;
            });
            const demandTotal = dailySeries.reduce((sum, qty) => sum + qty, 0);
            const avgDailyDemandValue = demandTotal / totalDays;
            const avgWeeklyUsage = avgDailyDemandValue * 7;
            const minLevel = branchCfg ? branchCfg.minLevel : (item.minLevel ?? 0);
            const maxLevel = branchCfg ? branchCfg.maxLevel : (item.maxLevel ?? null);
            const leadTimeDays = branchCfg?.leadTimeDays ?? item.leadTimeDays ?? 3;

            const computedSafetyStock = computeSafetyStock({
                dailyUsage: dailySeries,
                leadTimeDays,
            });
            const safetyStockQty = branchCfg?.safetyStockQty ?? computedSafetyStock;
            const reorderPoint = computeReorderPoint({
                avgDailyUsage: avgDailyDemandValue,
                leadTimeDays,
                safetyStockQty,
            });

            const hasManualPar = branchCfg?.parLevel !== null && branchCfg?.parLevel !== undefined;
            const demandBasedPar = Math.ceil(avgWeeklyUsage * (leadTimeDays / 7));
            const parLevel = hasManualPar
                ? Math.max(minLevel, branchCfg!.parLevel as number)
                : Math.max(minLevel, demandBasedPar);
            const targetCoverDays = branchCfg?.targetCoverDays ?? null;
            let recommendedParLevel: number;
            let parDelta: number | null;
            let parBasis: ParBasis;
            let recalcSuggested: boolean;
            if (targetCoverDays !== null) {
                recommendedParLevel = computeCoveragePar({
                    avgDailyDemand: avgDailyDemandValue,
                    targetCoverDays,
                    safetyStockQty,
                    minLevel,
                });
                parBasis = "COVERAGE";
                parDelta = r4(recommendedParLevel - parLevel);
                recalcSuggested = Math.abs(recommendedParLevel - parLevel) > 1e-6;
            } else {
                recommendedParLevel = parLevel;
                parDelta = null;
                parBasis = hasManualPar ? "MANUAL" : "DEMAND_LEAD_TIME";
                recalcSuggested = false;
            }
            const suggestedOrderQty = r4(Math.max(0, parLevel - currentStock));

            let status: ParStatus = "OK";
            if (minLevel > 0 && currentStock < minLevel) status = "BELOW_MIN";
            else if (currentStock < parLevel) status = "BELOW_PAR";
            else if (maxLevel !== null && currentStock > maxLevel) status = "ABOVE_MAX";

            return {
                itemId: item.id,
                itemName: item.name,
                sku: item.sku || undefined,
                category: item.category,
                unit: item.unit,
                currentStock: r4(currentStock),
                minLevel,
                maxLevel,
                avgWeeklyUsage: r4(avgWeeklyUsage),
                avgDailyDemand: r4(avgDailyDemandValue),
                safetyStockQty: r4(safetyStockQty),
                reorderPoint: r4(reorderPoint),
                targetCoverDays,
                recommendedParLevel: r4(recommendedParLevel),
                parDelta,
                parBasis,
                recalcSuggested,
                parLevel,
                suggestedOrderQty,
                status,
                configSource: branchCfg ? "BRANCH" : "ITEM_DEFAULT",
            };
        });

        rows.sort((a, b) => b.suggestedOrderQty * this.parPriority(b.status)
            - a.suggestedOrderQty * this.parPriority(a.status));

        return {
            branchId,
            belowParCount: rows.filter(r => r.status === "BELOW_MIN" || r.status === "BELOW_PAR").length,
            rows,
        };
    }

    /** Orden de prioridad: faltantes críticos primero, excesos al final. */
    private static parPriority(status: ParStatus): number {
        switch (status) {
            case "BELOW_MIN": return 3;
            case "BELOW_PAR": return 2;
            case "ABOVE_MAX": return 1;
            default: return 0;
        }
    }

    /**
     * Valorización del inventario actual: cantidad en mano × costo efectivo
     * por lote (costo del lote; si no tiene, costo promedio/último/estándar
     * del insumo). Puede ser por sucursal o consolidada de la empresa.
     */
    static async getValuationReport(
        companyId: string,
        branchId?: string
    ): Promise<ValuationReport> {
        const conditions = [
            eq(branches.companyId, companyId),
            eq(inventoryBatches.status, 'AVAILABLE'),
            gt(inventoryBatches.currentQuantity, '0'),
        ];
        if (branchId) conditions.push(eq(inventoryBatches.branchId, branchId));

        const batches = await db.select({
            itemId: inventoryBatches.itemId,
            quantity: inventoryBatches.currentQuantity,
            unitCost: inventoryBatches.unitCost,
            averageCost: inventoryItems.averageCost,
            lastCost: inventoryItems.lastCost,
            standardCost: inventoryItems.standardCost,
            itemName: inventoryItems.name,
            category: inventoryItems.category,
            unit: inventoryItems.unit,
        })
            .from(inventoryBatches)
            .innerJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
            .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
            .where(and(...conditions));

        const byItem = new Map<string, ValuationRow>();

        for (const b of batches) {
            const qty = Number(b.quantity);
            if (qty <= 0) continue;

            const effectiveUnitCost = b.unitCost
                ?? b.averageCost
                ?? b.lastCost
                ?? b.standardCost
                ?? 0;

            let row = byItem.get(b.itemId);
            if (!row) {
                row = {
                    itemId: b.itemId,
                    itemName: b.itemName,
                    category: b.category,
                    unit: b.unit,
                    quantityOnHand: 0,
                    effectiveUnitCostCents: effectiveUnitCost,
                    totalValueCents: 0,
                    batchCount: 0,
                };
                byItem.set(b.itemId, row);
            }

            row.quantityOnHand += qty;
            row.totalValueCents += Math.round(qty * effectiveUnitCost);
            row.batchCount += 1;
        }

        const rows = [...byItem.values()].map(r => {
            const qtyOnHand = r4(r.quantityOnHand);
            const totalVal = Math.round(r.totalValueCents);
            return {
                ...r,
                quantityOnHand: qtyOnHand,
                effectiveUnitCostCents: qtyOnHand > 0 ? Math.round(totalVal / qtyOnHand) : 0,
                totalValueCents: totalVal,
            };
        }).sort((a, b) => b.totalValueCents - a.totalValueCents);

        const categoryTotals = new Map<string, number>();
        for (const r of rows) {
            const key = r.category ?? "Sin categoría";
            categoryTotals.set(key, (categoryTotals.get(key) ?? 0) + r.totalValueCents);
        }

        return {
            companyId,
            branchId,
            asOf: new Date().toISOString(),
            totalValueCents: rows.reduce((s, r) => s + r.totalValueCents, 0),
            byCategory: [...categoryTotals.entries()]
                .map(([category, totalValueCents]) => ({ category, totalValueCents }))
                .sort((a, b) => b.totalValueCents - a.totalValueCents),
            rows,
        };
    }

    /**
     * Reporte de mermas agregado por razón e insumo. STAFF/COURTESY son
     * consumo autorizado, así que se reportan en el desglose pero se excluyen
     * del total de pérdida real.
     */
    static async getWasteReport(
        companyId: string,
        startDate: Date,
        endDate: Date,
        branchId?: string
    ): Promise<WasteReport> {
        const conditions = [
            eq(inventoryWaste.companyId, companyId),
            gte(inventoryWaste.recordedAt, startDate),
            lte(inventoryWaste.recordedAt, endDate),
            // Pendientes/rechazadas no aparecen en el reporte: aún no son (o
            // nunca serán) consumo aceptado (Task 3 §8.1).
            wasteLossEligible,
        ];
        if (branchId) conditions.push(eq(inventoryWaste.branchId, branchId));

        const [byReasonRaw, byItemRaw] = await Promise.all([
            db.select({
                reason: inventoryWaste.reason,
                entries: sql<number>`cast(count(*) as integer)`,
                lossCents: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
            })
                .from(inventoryWaste)
                .where(and(...conditions))
                .groupBy(inventoryWaste.reason),
            db.select({
                itemId: inventoryWaste.itemId,
                recipeId: inventoryWaste.recipeId,
                itemName: inventoryItems.name,
                recipeName: recipes.name,
                unit: inventoryWaste.unit,
                entries: sql<number>`cast(count(*) as integer)`,
                quantity: sql<string>`coalesce(sum(${inventoryWaste.quantity}), 0)`,
                lossCents: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
            })
                .from(inventoryWaste)
                .leftJoin(inventoryItems, eq(inventoryWaste.itemId, inventoryItems.id))
                .leftJoin(recipes, eq(inventoryWaste.recipeId, recipes.id))
                .where(and(...conditions))
                .groupBy(
                    inventoryWaste.itemId,
                    inventoryWaste.recipeId,
                    inventoryItems.name,
                    recipes.name,
                    inventoryWaste.unit,
                ),
        ]);

        // sum()/count() llegan como string o number según el driver: coaccionar.
        const normalizeReason = byReasonRaw.map(r => ({
            reason: r.reason,
            entries: Number(r.entries),
            lossCents: Number(r.lossCents),
        }));
        const normalizeItem = byItemRaw.map(r => ({
            itemId: r.itemId ?? r.recipeId ?? "hold-time",
            itemName: r.itemName ?? (r.recipeName ? `${r.recipeName} (producto terminado)` : "Producto terminado (Hold Time)"),
            unit: r.unit,
            entries: Number(r.entries),
            quantity: r4(Number(r.quantity)),
            lossCents: Number(r.lossCents),
        }));

        const totalLossCents = normalizeReason.reduce((s, r) => s + r.lossCents, 0);
        const trueWasteLossCents = normalizeReason
            .filter(r => r.reason !== 'STAFF' && r.reason !== 'COURTESY')
            .reduce((s, r) => s + r.lossCents, 0);

        return {
            companyId,
            branchId,
            period: { start: startDate.toISOString(), end: endDate.toISOString() },
            totalLossCents,
            trueWasteLossCents,
            byReason: normalizeReason.sort((a, b) => b.lossCents - a.lossCents),
            byItem: normalizeItem.sort((a, b) => b.lossCents - a.lossCents),
        };
    }
}
