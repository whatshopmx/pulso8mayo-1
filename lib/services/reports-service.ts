import { db } from "@/lib/db";
import {
    salesEntries,
    salesConsumptionIdentities,
    salesConsumptionRevisions,
    recipes,
    recipeItems,
    inventoryItems,
    inventoryMovements,
} from "@/lib/db/schema";
import { eq, and, gte, lte, sql, inArray, desc } from "drizzle-orm";
import { InventoryReportsService } from "./inventory-reports-service";
import {
    buildExpandedRecipeLeavesMap,
    loadTenantUnitConversions,
} from "./recipe-cost-engine";
import { saleSnapshotDemand } from "./sale-consumption-snapshot";

export type SemaphoreStatus = "SUCCESS" | "WARNING" | "DANGER" | "MISSING_DATA";

export interface VarianceReportRow {
    itemId: string;
    itemName: string;
    sku?: string;
    unit: string;
    theoreticalQty: number;
    actualQty: number | null;
    wasteQty: number;
    /** Informativo: salidas por transferencia ya descontadas en `actualQty` (getUsageReport). */
    transfersOutQty: number;
    /** `actualQty - wasteQty - theoreticalQty` (sin doble resta de transferencias). */
    varianceQty: number | null;
    variancePercent: number | null; // (varianceQty / theoreticalQty) * 100
    unitCostCents: number;
    theoreticalCostCents: number;
    actualCostCents: number | null;
    varianceCostCents: number | null;
    status: SemaphoreStatus;
    actionableNote?: string;
}

function toSaleDayKey(date: Date | string): string {
    if (typeof date === "string") return date.slice(0, 10);
    return date.toISOString().slice(0, 10);
}

export class ReportsService {
    /**
     * Calculates theoretical vs actual consumption for all items in a branch over a period.
     *
     * QSR-INV-01 / Tasks 1–2:
     * - `InventoryReportsService.getUsageReport` ya descuenta transferencias salientes
     *   dentro de `actualQty`, por lo que `varianceQty` no vuelve a restar `transfersOutQty`.
     * - La demanda teórica prioriza `sales_consumption_revisions.recipeSnapshot` (histórico
     *   inmutable) y hace fallback en batch con `recipe-cost-engine` (conversiones + yield)
     *   para ventas legadas sin revisión, eliminando el N+1.
     */
    static async getVarianceReport(
        branchId: string,
        startDate: Date,
        endDate: Date
    ): Promise<VarianceReportRow[]> {
        const startDay = toSaleDayKey(startDate);
        const endDay = toSaleDayKey(endDate);

        // 1. Fetch sales entries and latest consumption revisions in the period
        const [sales, latestRevisions] = await Promise.all([
            db.select()
                .from(salesEntries)
                .where(
                    and(
                        eq(salesEntries.branchId, branchId),
                        gte(salesEntries.saleDate, startDate),
                        lte(salesEntries.saleDate, endDate)
                    )
                ),
            typeof db.selectDistinctOn === "function"
                ? db.selectDistinctOn([salesConsumptionRevisions.identityId], {
                    identityId: salesConsumptionRevisions.identityId,
                    recipeId: salesConsumptionRevisions.recipeId,
                    quantitySold: salesConsumptionRevisions.quantitySold,
                    recipeSnapshot: salesConsumptionRevisions.recipeSnapshot,
                    saleDay: salesConsumptionIdentities.saleDay,
                })
                    .from(salesConsumptionRevisions)
                    .innerJoin(
                        salesConsumptionIdentities,
                        eq(salesConsumptionRevisions.identityId, salesConsumptionIdentities.id),
                    )
                    .where(
                        and(
                            eq(salesConsumptionIdentities.branchId, branchId),
                            gte(salesConsumptionIdentities.saleDay, startDay),
                            lte(salesConsumptionIdentities.saleDay, endDay),
                        )
                    )
                    .orderBy(salesConsumptionRevisions.identityId, desc(salesConsumptionRevisions.revision))
                : Promise.resolve([]),
        ]);

        // 2. Calculate Theoretical Consumption per Item
        const theoreticalQtyMap = new Map<string, number>();
        const coveredByDayRecipe = new Map<string, number>();

        for (const rev of latestRevisions) {
            const qtySoldNum = parseFloat(rev.quantitySold);
            if (!Number.isFinite(qtySoldNum) || qtySoldNum <= 0) continue;

            try {
                const demand = saleSnapshotDemand(rev.recipeSnapshot, rev.quantitySold);
                for (const row of demand) {
                    const qty = parseFloat(row.quantity);
                    if (Number.isFinite(qty) && qty > 0) {
                        theoreticalQtyMap.set(row.itemId, (theoreticalQtyMap.get(row.itemId) ?? 0) + qty);
                    }
                }
                const dayKey = `${toSaleDayKey(rev.saleDay)}|${rev.recipeId}`;
                coveredByDayRecipe.set(dayKey, (coveredByDayRecipe.get(dayKey) ?? 0) + qtySoldNum);
            } catch {
                // Snapshot inválido/corrupto: se deja sin cubrir para caer al fallback de receta actual.
            }
        }

        // Ventas legadas (o porción no cubierta por revisiones con snapshot)
        const uncoveredSales: Array<{ companyId: string; recipeId: string; quantitySold: number }> = [];
        for (const sale of sales) {
            const qtySold = parseFloat(sale.quantitySold);
            if (!Number.isFinite(qtySold) || qtySold <= 0) continue;

            const dayKey = `${toSaleDayKey(sale.saleDate)}|${sale.recipeId}`;
            const covered = coveredByDayRecipe.get(dayKey) ?? 0;
            const remaining = qtySold - covered;
            if (covered > 0) {
                coveredByDayRecipe.set(dayKey, Math.max(0, covered - qtySold));
            }
            if (remaining > 0.00005) {
                uncoveredSales.push({
                    companyId: sale.companyId,
                    recipeId: sale.recipeId,
                    quantitySold: remaining,
                });
            }
        }

        if (uncoveredSales.length > 0) {
            const companyId = uncoveredSales[0].companyId;
            const [companyRecipes, companyInvItems, conversions] = await Promise.all([
                db.select({
                    id: recipes.id,
                    baseYield: recipes.baseYield,
                    unit: recipes.unit,
                })
                    .from(recipes)
                    .where(eq(recipes.companyId, companyId)),
                db.select({
                    id: inventoryItems.id,
                    unit: inventoryItems.unit,
                    yieldPercent: inventoryItems.yieldPercent,
                })
                    .from(inventoryItems)
                    .where(eq(inventoryItems.companyId, companyId)),
                loadTenantUnitConversions(companyId),
            ]);

            const recipeIds = companyRecipes.map((r) => r.id);
            const companyRecipeItems = recipeIds.length > 0
                ? await db.select({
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

            for (const sale of uncoveredSales) {
                const leaves = expandedMap.get(sale.recipeId) ?? [];
                for (const leaf of leaves) {
                    theoreticalQtyMap.set(
                        leaf.itemId,
                        (theoreticalQtyMap.get(leaf.itemId) ?? 0) + leaf.qtyPerYield * sale.quantitySold,
                    );
                }
            }
        }

        // 3. Get Actual Usage from Inventory Reports Service (Initial + NetFlow[Purchases+Transfers+Returns] - Final)
        const usageReport = await InventoryReportsService.getUsageReport(branchId, startDate, endDate);
        const usageMap = new Map(usageReport.rows.map(r => [r.itemId, r]));

        // 4. Fetch waste and transfers out (waste se resta del uso; transfersOut queda solo informativo)
        const nonConsumptionMovements = await db.select({
            itemId: inventoryMovements.itemId,
            type: inventoryMovements.type,
            qty: sql<string>`coalesce(sum(${inventoryMovements.quantityChange}), 0)`
        })
        .from(inventoryMovements)
        .where(
            and(
                eq(inventoryMovements.branchId, branchId),
                gte(inventoryMovements.timestamp, startDate),
                lte(inventoryMovements.timestamp, endDate),
                sql`(${inventoryMovements.type} = 'TRANSFER' AND ${inventoryMovements.quantityChange} < 0) OR (${inventoryMovements.type} = 'WASTE' AND coalesce(${inventoryMovements.reason}, '') NOT IN ('STAFF', 'COURTESY'))`
            )
        )
        .groupBy(inventoryMovements.itemId, inventoryMovements.type);

        const wasteMap = new Map<string, number>();
        const transfersOutMap = new Map<string, number>();

        for (const mov of nonConsumptionMovements) {
            const qty = Math.abs(parseFloat(mov.qty));
            if (mov.type === 'WASTE') {
                wasteMap.set(mov.itemId, (wasteMap.get(mov.itemId) || 0) + qty);
            } else if (mov.type === 'TRANSFER') {
                transfersOutMap.set(mov.itemId, (transfersOutMap.get(mov.itemId) || 0) + qty);
            }
        }

        // 5. Metadata de insumos en una sola consulta
        const allItemIds = new Set([
            ...theoreticalQtyMap.keys(),
            ...usageReport.rows.map(r => r.itemId),
            ...wasteMap.keys(),
            ...transfersOutMap.keys()
        ]);

        const itemRows = allItemIds.size > 0
            ? await db.select()
                .from(inventoryItems)
                .where(inArray(inventoryItems.id, [...allItemIds]))
            : [];
        const itemMap = new Map(itemRows.map(i => [i.id, i]));

        const report: VarianceReportRow[] = [];

        for (const itemId of allItemIds) {
            const item = itemMap.get(itemId);
            const usageRow = usageMap.get(itemId);
            const name = item?.name ?? usageRow?.itemName ?? "Insumo desconocido";
            const unit = item?.unit ?? usageRow?.unit ?? "UNIT";
            const sku = item?.sku ?? usageRow?.sku ?? undefined;

            const theoreticalQty = theoreticalQtyMap.get(itemId) || 0;
            const actualQty = usageRow?.usageQty ?? null;
            
            const wasteQty = wasteMap.get(itemId) || 0;
            const transfersOutQty = transfersOutMap.get(itemId) || 0;

            const unitCostCents = item
                ? (item.averageCost ?? item.lastCost ?? item.standardCost ?? 0)
                : (usageRow?.unitCostCents ?? 0);
            const theoreticalCostCents = Math.round(theoreticalQty * unitCostCents);

            let varianceQty: number | null = null;
            let variancePercent: number | null = null;
            let actualCostCents: number | null = null;
            let varianceCostCents: number | null = null;
            let status: SemaphoreStatus = "MISSING_DATA";
            let actionableNote: string | undefined = undefined;

            if (actualQty === null) {
                actionableNote = "Falta conteo físico inicial o final en este periodo.";
            } else {
                // `actualQty` de getUsageReport ya descuenta transferencias salientes;
                // restar solo la merma real y el consumo teórico evita doble descuento.
                varianceQty = actualQty - wasteQty - theoreticalQty;
                
                if (theoreticalQty > 0) {
                    variancePercent = (varianceQty / theoreticalQty) * 100;
                } else {
                    variancePercent = varianceQty === 0 ? 0 : 100; // Flag significant unrecorded usage
                }

                actualCostCents = Math.round(actualQty * unitCostCents);
                varianceCostCents = Math.round(varianceQty * unitCostCents);

                const absPercent = Math.abs(variancePercent);
                if (absPercent < 1.5) {
                    status = "SUCCESS";
                } else if (absPercent <= 3.0) {
                    status = "WARNING";
                } else {
                    status = "DANGER";
                }
            }

            report.push({
                itemId,
                itemName: name,
                sku,
                unit,
                theoreticalQty: parseFloat(theoreticalQty.toFixed(4)),
                actualQty: actualQty !== null ? parseFloat(actualQty.toFixed(4)) : null,
                wasteQty: parseFloat(wasteQty.toFixed(4)),
                transfersOutQty: parseFloat(transfersOutQty.toFixed(4)),
                varianceQty: varianceQty !== null ? parseFloat(varianceQty.toFixed(4)) : null,
                variancePercent: variancePercent !== null ? parseFloat(variancePercent.toFixed(2)) : null,
                unitCostCents,
                theoreticalCostCents,
                actualCostCents,
                varianceCostCents,
                status,
                actionableNote,
            });
        }

        // Ordenar por impacto en dinero (descendente), y luego los de missing data
        report.sort((a, b) => {
            if (a.varianceCostCents === null && b.varianceCostCents === null) return 0;
            if (a.varianceCostCents === null) return 1;
            if (b.varianceCostCents === null) return -1;
            return Math.abs(b.varianceCostCents) - Math.abs(a.varianceCostCents);
        });

        return report;
    }
}
