import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { hasPermission, type Role } from "@/lib/permissions";
import { ReportsService } from "@/lib/services/reports-service";
import {
    classifyVarianceSeverity,
    computePeriodInventoryVariance,
} from "@/lib/services/inventory-variance-engine";
import { db } from "@/lib/db";
import { dailySalesCuts } from "@/lib/db/schema";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";

const querySchema = z.object({
    startDate: z.string().optional(),
    endDate: z.string().optional(),
});

export async function GET(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const url = new URL(req.url);
        const validated = querySchema.parse({
            startDate: url.searchParams.get("startDate") || undefined,
            endDate: url.searchParams.get("endDate") || undefined,
        });

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "read") || !hasPermission(role, "reports", "read")) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar el reporte de varianza" },
                { status: 403 }
            );
        }
        const branchId = enforceBranchScope(role, session.user.branchId, url.searchParams.get("branchId"));
        if (!branchId) {
            return NextResponse.json(
                { error: "Selecciona una sucursal para ver el reporte de varianza" },
                { status: 400 }
            );
        }
        await assertBranchOfCompany(session.user.companyId, branchId);

        // Default to last 30 days if not provided
        const endDate = validated.endDate ? new Date(validated.endDate) : new Date();
        const startDate = validated.startDate 
            ? new Date(validated.startDate) 
            : new Date(new Date().setDate(endDate.getDate() - 30));

        const startIso = startDate.toISOString().slice(0, 10);
        const endIso = endDate.toISOString().slice(0, 10);

        const [report, salesRow] = await Promise.all([
            ReportsService.getVarianceReport(branchId, startDate, endDate),
            db
                .select({
                    totalCents: sql<number>`coalesce(sum(${dailySalesCuts.totalSales}), 0)::int`,
                })
                .from(dailySalesCuts)
                .where(
                    and(
                        eq(dailySalesCuts.companyId, session.user.companyId),
                        eq(dailySalesCuts.branchId, branchId),
                        gte(dailySalesCuts.businessDate, startIso),
                        lte(dailySalesCuts.businessDate, endIso),
                    ),
                )
                .limit(1)
                .then((rows) => rows[0])
                .catch(() => ({ totalCents: 0 })),
        ]);

        const netSalesCents = Number(salesRow?.totalCents ?? 0);
        const reportItems = Array.isArray((report as unknown as { items?: unknown[] })?.items)
            ? ((report as unknown as { items: Array<Record<string, unknown>> }).items)
            : Array.isArray(report)
                ? (report as unknown as Array<Record<string, unknown>>)
                : [];

        const inventoryDiff = computePeriodInventoryVariance({
            branchId,
            periodStart: startIso,
            periodEnd: endIso,
            netSalesCents,
            items: reportItems.map((row) => ({
                itemId: String(row.itemId ?? row.id ?? ""),
                itemName: String(row.itemName ?? row.name ?? "Insumo"),
                unit: String(row.unit ?? "u"),
                unitCostCents: Math.round(Number(row.unitCostCents ?? row.lastCost ?? 0)),
                openingQty: row.openingQty !== undefined ? Number(row.openingQty) : 0,
                purchasesQty: Number(row.purchasesQty ?? row.receivedQty ?? 0),
                transfersInQty: Number(row.transfersInQty ?? 0),
                transfersOutQty: Number(row.transfersOutQty ?? 0),
                closingQty: row.closingQty !== undefined ? Number(row.closingQty) : 0,
                recordedWasteQty: Number(row.wasteQty ?? row.recordedWasteQty ?? 0),
                theoreticalQty: Number(row.theoreticalQty ?? row.theoreticalUsage ?? 0),
            })),
        });

        return NextResponse.json({
            success: true,
            report,
            inventoryDiff,
            thresholds: {
                warningPct: 1.0,
                criticalPct: 2.0,
                overallSeverity: classifyVarianceSeverity(inventoryDiff.totalVariancePctOfSales),
            },
            startDate,
            endDate,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Variance report error:", error);
        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to load variance report" },
            { status: 500 }
        );
    }
}
