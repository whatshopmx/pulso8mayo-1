import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { isApiError } from "@/lib/api/error";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { db } from "@/lib/db";
import { receivingReports, receivingReportItems, inventoryItems, suppliers } from "@/lib/db/schema";
import { eq, and, gte, sql } from "drizzle-orm";

/**
 * GET /api/inventory/supplier-variance
 * Fase 5: varianza por proveedor (ordenado vs. recibido) agregada sobre
 * receiving_report_items. Alimenta la card del dashboard de proveedores:
 * "Proveedor X: −4% de faltante los viernes".
 */
export async function GET(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();

    const canRead =
      user.role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "suppliers",
            "read",
          )
        : hasPermission(user.role, "inventory", "read");

    if (!canRead) {
      return NextResponse.json({ error: "Sin permisos" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;
    const scope = resolveBranchScope(user.role as Role, user.branchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return NextResponse.json({ suppliers: [] });
    }
    if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
      return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
    }
    const branchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
    if (branchId) {
      await assertBranchOfCompany(tenantId, branchId);
    }

    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const conditions = [
      eq(receivingReports.companyId, tenantId),
      gte(receivingReports.receivedAt, ninetyDaysAgo),
      sql`${receivingReportItems.orderedQuantity} IS NOT NULL`,
    ];
    if (branchId) {
      conditions.push(eq(receivingReports.branchId, branchId));
    }

    const rows = await db
      .select({
        reportId: receivingReports.id,
        supplierId: receivingReports.supplierId,
        supplierName: suppliers.name,
        itemName: inventoryItems.name,
        orderedQty: receivingReportItems.orderedQuantity,
        receivedQty: receivingReportItems.receivedQuantity,
        unitCost: receivingReportItems.unitCost,
        receivedAt: receivingReports.receivedAt,
      })
      .from(receivingReportItems)
      .innerJoin(receivingReports, eq(receivingReportItems.receivingReportId, receivingReports.id))
      .leftJoin(suppliers, eq(receivingReports.supplierId, suppliers.id))
      .leftJoin(inventoryItems, eq(receivingReportItems.itemId, inventoryItems.id))
      .where(and(...conditions));

    const bySupplier = new Map<string, {
      supplierId: string;
      name: string;
      reportIds: Set<string>;
      shortQty: number;
      receivedQty: number;
      orderedQty: number;
      shortValueCents: number;
      byDay: Record<string, { shortQty: number; count: number }>;
    }>();

    const addDay = (map: Record<string, { shortQty: number; count: number }>, day: string, short: number) => {
      if (!map[day]) map[day] = { shortQty: 0, count: 0 };
      map[day].shortQty += short;
      map[day].count += 1;
    };

    for (const r of rows) {
      const sid = r.supplierId || "unknown";
      if (!bySupplier.has(sid)) {
        bySupplier.set(sid, {
          supplierId: sid,
          name: r.supplierName || "Sin proveedor",
          reportIds: new Set<string>(),
          shortQty: 0,
          receivedQty: 0,
          orderedQty: 0,
          shortValueCents: 0,
          byDay: {},
        });
      }
      const agg = bySupplier.get(sid)!;
      if (r.reportId) agg.reportIds.add(r.reportId);
      const ordered = Number(r.orderedQty ?? 0);
      const received = Number(r.receivedQty ?? 0);
      const short = Math.max(0, ordered - received);
      agg.orderedQty += ordered;
      agg.receivedQty += received;
      agg.shortQty += short;
      agg.shortValueCents += Math.round(short * (r.unitCost ?? 0));
      if (short > 0 && r.receivedAt) {
        const day = new Date(r.receivedAt).toLocaleDateString("es-MX", { weekday: "long" });
        addDay(agg.byDay, day, short);
      }
    }

    const result = Array.from(bySupplier.values())
      .map((a) => {
        const shortagePct = a.orderedQty > 0 ? (a.shortQty / a.orderedQty) * 100 : 0;
        // pico = día con más faltante
        let peakDay: { day: string; shortQty: number } | null = null;
        for (const [day, v] of Object.entries(a.byDay)) {
          if (!peakDay || v.shortQty > peakDay.shortQty) peakDay = { day, shortQty: v.shortQty };
        }
        return {
          supplierId: a.supplierId,
          name: a.name,
          reports: a.reportIds.size,
          shortQty: a.shortQty,
          orderedQty: a.orderedQty,
          receivedQty: a.receivedQty,
          shortagePct: Math.round(shortagePct * 100) / 100,
          shortValueCents: a.shortValueCents,
          byDay: a.byDay,
          peakDay,
        };
      })
      .sort((a, b) => b.shortValueCents - a.shortValueCents || b.shortagePct - a.shortagePct);

    return NextResponse.json({ suppliers: result });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Failed to compute supplier variance", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}