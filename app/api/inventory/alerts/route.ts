import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { StockAlertService } from "@/lib/services/stock-alert-service";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { branches } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * GET /api/inventory/alerts
 * Get stock alerts for a branch
 */
export async function GET(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "read")) {
            return NextResponse.json({ error: "No tienes permisos para consultar alertas" }, { status: 403 });
        }

        const { searchParams } = new URL(req.url);
        const branchId = enforceBranchScope(role, session.user.branchId, searchParams.get("branchId"));

        if (!branchId) {
            return NextResponse.json({ error: "Branch ID required" }, { status: 400 });
        }

        await assertBranchOfCompany(session.user.companyId, branchId);

        const [lowStock, outOfStock, expiringSoon, expired] = await Promise.all([
            StockAlertService.getLowStockItems(branchId),
            StockAlertService.getOutOfStockItems(branchId),
            StockAlertService.getExpiringSoonItems(branchId),
            StockAlertService.getExpiredItems(branchId)
        ]);

        return NextResponse.json({
            lowStock,
            outOfStock,
            expiringSoon,
            expired,
            summary: {
                lowStockCount: lowStock.length,
                outOfStockCount: outOfStock.length,
                expiringSoonCount: expiringSoon.length,
                expiredCount: expired.length
            }
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("[Inventory Alerts API] Error:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

/**
 * POST /api/inventory/alerts
 * Check stock levels and send alerts
 */
export async function POST(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "update")) {
            return NextResponse.json({ error: "No tienes permisos para ejecutar verificación de alertas" }, { status: 403 });
        }

        const { searchParams } = new URL(req.url);
        const branchId = enforceBranchScope(role, session.user.branchId, searchParams.get("branchId"));

        if (branchId) {
            await assertBranchOfCompany(session.user.companyId, branchId);
        }

        // Check all company branches if no branchId provided (only possible for COMPANY-scoped roles)
        const branchIds = branchId ? [branchId] :
            (await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, (tx) =>
                tx.query.branches.findMany({
                    where: eq(branches.companyId, session.user.companyId!)
                })
            )).map(b => b.id);

        const allAlerts = [];

        for (const bid of branchIds) {
            const alerts = await StockAlertService.checkStockLevels(bid);
            allAlerts.push(...alerts);
        }

        // Send notifications
        const { sent, failed } = await StockAlertService.sendAlerts(
            allAlerts,
            session.user.companyId
        );

        return NextResponse.json({
            alertsGenerated: allAlerts.length,
            notificationsSent: sent,
            notificationsFailed: failed
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("[Inventory Alerts API] Error:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
