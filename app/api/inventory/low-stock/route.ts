import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { hasPermission, type Role } from "@/lib/permissions";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, inventoryBatches } from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";

/**
 * GET /api/inventory/low-stock
 * Get items with low stock levels (including out-of-stock items with 0 batches)
 */
export async function GET(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "read")) {
            return NextResponse.json({ error: "No tienes permisos para consultar stock bajo" }, { status: 403 });
        }
        const branchId = enforceBranchScope(role, session.user.branchId, searchParams.get("branchId"));
        if (!branchId) {
            return NextResponse.json(
                { error: "Selecciona una sucursal para consultar stock bajo" },
                { status: 400 }
            );
        }

        await assertBranchOfCompany(session.user.companyId, branchId);

        const includeOk = searchParams.get("includeOk") === "true";

        const { items, stockLevels } = await withCompanyContext(
            { companyId: session.user.companyId, branchId, actorId: session.user.id },
            async (tx) => {
                // 1. Load active items for the authenticated company (so 0-stock items are NOT dropped)
                const activeItems = await tx.select({
                    id: inventoryItems.id,
                    name: inventoryItems.name,
                    sku: inventoryItems.sku,
                    category: inventoryItems.category,
                    minLevel: inventoryItems.minLevel,
                    unit: inventoryItems.unit,
                    supplierId: inventoryItems.supplierId,
                })
                .from(inventoryItems)
                .where(
                    and(
                        eq(inventoryItems.companyId, session.user.companyId!),
                        eq(inventoryItems.active, true)
                    )
                );

                if (activeItems.length === 0) {
                    return { items: activeItems, stockLevels: [] as { itemId: string; totalStock: number }[] };
                }

                // 2. Get available stock levels for this verified branch
                const levels = await tx.select({
                    itemId: inventoryBatches.itemId,
                    totalStock: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
                })
                .from(inventoryBatches)
                .where(
                    and(
                        eq(inventoryBatches.branchId, branchId),
                        eq(inventoryBatches.status, 'AVAILABLE')
                    )
                )
                .groupBy(inventoryBatches.itemId);

                return { items: activeItems, stockLevels: levels };
            }
        );

        if (items.length === 0) {
            return NextResponse.json({
                success: true,
                items: [],
            });
        }

        const stockByItem = new Map(stockLevels.map(s => [s.itemId, Number(s.totalStock || 0)]));

        const itemsWithStock = items.map(item => {
            const currentStock = stockByItem.get(item.id) ?? 0;
            const minLevel = item.minLevel || 0;

            return {
                ...item,
                currentStock,
                minLevel,
                isLowStock: minLevel > 0 ? currentStock < minLevel : currentStock <= 0,
                shortage: Math.max(0, minLevel - currentStock),
                suggestedReorder: minLevel > 0 ? Math.max(0, (minLevel * 2) - currentStock) : 0,
            };
        });

        let filteredItems = itemsWithStock;
        if (!includeOk) {
            filteredItems = itemsWithStock.filter(item => item.isLowStock);
        }

        filteredItems.sort((a, b) => b.shortage - a.shortage);

        return NextResponse.json({
            success: true,
            items: filteredItems,
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Low stock error:", error);
        return NextResponse.json(
            { error: "Failed to fetch low stock items" },
            { status: 500 }
        );
    }
}
