import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, inventoryBatches, inventoryMovements, inventoryAlerts, inventoryWaste, invoices, branches } from "@/lib/db/schema";
import { eq, and, sql, desc, lte, gte } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { wasteLossEligible } from "@/lib/inventory/waste-kpi";
import { ExpirationAlertService } from "@/lib/services/expiration-alert-service";
// Task 5 plan-loteprod-gaps (§6.4): tiempo de retención en línea.
import { HoldTimeService } from "@/lib/services/hold-time-service";
import { getOpenShortfallsSummary } from "@/lib/services/sale-shortfall-service";

export async function GET(req: NextRequest) {
  try {
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    if (!hasPermission(user.role, 'inventory', 'read')) {
      return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
    }

    if (!tenant.id) {
      return NextResponse.json({ error: "Usuario no asignado a una empresa" }, { status: 403 });
    }

    const { searchParams } = new URL(req.url);
    const role = user.role as Role;
    const branchId = enforceBranchScope(role, user.branchId ?? tenant.branchId, searchParams.get("branchId"));
    if (branchId) {
      await assertBranchOfCompany(tenant.id, branchId);
    }

    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const currentMonthStart = new Date();
    currentMonthStart.setDate(1);
    currentMonthStart.setHours(0, 0, 0, 0);

    const {
      totalProducts,
      activeAlertsCount,
      totalStockValue,
      branchesWithStock,
      stockByCategory,
      recentMovements,
      topLowStock,
      threeWayMatchRate,
      wasteLossTotal,
      topExpiring,
      attribution,
    } = await withCompanyContext(
      { companyId: tenant.id, branchId: branchId ?? null, actorId: user.id },
      async (tx) => {
        const totalProducts = await tx.select({ count: sql<number>`count(*)` })
          .from(inventoryItems)
          .where(and(
            eq(inventoryItems.companyId, tenant.id),
            eq(inventoryItems.active, true)
          ))
          .then(r => r[0]?.count || 0);

        const activeAlertsCount = await tx.select({ count: sql<number>`count(*)` })
          .from(inventoryAlerts)
          .where(and(
            eq(inventoryAlerts.companyId, tenant.id),
            ...(branchId ? [eq(inventoryAlerts.branchId, branchId)] : []),
            eq(inventoryAlerts.status, 'ACTIVE')
          ))
          .then(r => r[0]?.count || 0);

        const totalStockValue = branchId
          ? await tx.select({
              value: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0)`
            })
              .from(inventoryBatches)
              .where(and(
                eq(inventoryBatches.branchId, branchId),
                eq(inventoryBatches.status, 'AVAILABLE')
              ))
              .then(r => r[0]?.value || 0)
          : await tx.select({
              value: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0)`
            })
            .from(inventoryBatches)
            .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
            .where(and(
              eq(branches.companyId, tenant.id),
              eq(inventoryBatches.status, 'AVAILABLE')
            ))
            .then(r => r[0]?.value || 0);

        const branchesWithStock = await tx.select({
          branchId: inventoryBatches.branchId,
        })
          .from(inventoryBatches)
          .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
          .where(and(
            eq(branches.companyId, tenant.id),
            eq(inventoryBatches.status, 'AVAILABLE')
          ))
          .groupBy(inventoryBatches.branchId)
          .then(r => r.length);

        const stockByCategory = await tx.select({
          category: inventoryItems.category,
          count: sql<number>`count(*)`,
        })
          .from(inventoryItems)
          .where(and(
            eq(inventoryItems.companyId, tenant.id),
            eq(inventoryItems.active, true),
          ))
          .groupBy(inventoryItems.category)
          .orderBy(inventoryItems.category);

        const recentMovements = branchId
          ? await tx.select({
              date: sql<string>`date_trunc('day', ${inventoryMovements.timestamp})::text`,
              type: inventoryMovements.type,
              count: sql<number>`count(*)`,
            })
            .from(inventoryMovements)
            .where(and(
              eq(inventoryMovements.branchId, branchId),
              gte(inventoryMovements.timestamp, sevenDaysAgo)
            ))
            .groupBy(sql`date_trunc('day', ${inventoryMovements.timestamp})`, inventoryMovements.type)
            .orderBy(sql`date_trunc('day', ${inventoryMovements.timestamp})`)
          : await tx.select({
              date: sql<string>`date_trunc('day', ${inventoryMovements.timestamp})::text`,
              type: inventoryMovements.type,
              count: sql<number>`count(*)`,
            })
            .from(inventoryMovements)
            .innerJoin(branches, eq(inventoryMovements.branchId, branches.id))
            .where(and(
              eq(branches.companyId, tenant.id),
              gte(inventoryMovements.timestamp, sevenDaysAgo)
            ))
            .groupBy(sql`date_trunc('day', ${inventoryMovements.timestamp})`, inventoryMovements.type)
            .orderBy(sql`date_trunc('day', ${inventoryMovements.timestamp})`);

        const topLowStock = branchId
          ? await tx.select({
              itemId: inventoryItems.id,
              itemName: inventoryItems.name,
              minLevel: inventoryItems.minLevel,
              unit: inventoryItems.unit,
              branchId: inventoryBatches.branchId,
              branchName: branches.name,
              totalStock: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
            })
            .from(inventoryItems)
            .leftJoin(inventoryBatches, eq(inventoryItems.id, inventoryBatches.itemId))
            .leftJoin(branches, eq(inventoryBatches.branchId, branches.id))
            .where(and(
              eq(inventoryItems.companyId, tenant.id),
              eq(inventoryItems.active, true),
              eq(inventoryBatches.branchId, branchId),
              eq(inventoryBatches.status, 'AVAILABLE')
            ))
            .groupBy(inventoryItems.id, inventoryItems.name, inventoryItems.minLevel, inventoryItems.unit, inventoryBatches.branchId, branches.name)
            .having(sql`(coalesce(sum(${inventoryBatches.currentQuantity}), 0) < coalesce(${inventoryItems.minLevel}, 0)) or (coalesce(sum(${inventoryBatches.currentQuantity}), 0) = 0)`)
            .orderBy(sql`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`)
            .limit(5)
          : await tx.select({
              itemId: inventoryItems.id,
              itemName: inventoryItems.name,
              minLevel: inventoryItems.minLevel,
              unit: inventoryItems.unit,
              branchId: inventoryBatches.branchId,
              branchName: branches.name,
              totalStock: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
            })
            .from(inventoryItems)
            .leftJoin(inventoryBatches, eq(inventoryItems.id, inventoryBatches.itemId))
            .leftJoin(branches, eq(inventoryBatches.branchId, branches.id))
            .where(and(
              eq(inventoryItems.companyId, tenant.id),
              eq(inventoryItems.active, true),
              eq(branches.companyId, tenant.id),
              eq(inventoryBatches.status, 'AVAILABLE')
            ))
            .groupBy(inventoryItems.id, inventoryItems.name, inventoryItems.minLevel, inventoryItems.unit, inventoryBatches.branchId, branches.name)
            .having(sql`(coalesce(sum(${inventoryBatches.currentQuantity}), 0) < coalesce(${inventoryItems.minLevel}, 0)) or (coalesce(sum(${inventoryBatches.currentQuantity}), 0) = 0)`)
            .orderBy(sql`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`)
            .limit(10);

        const threeWayMatchRate = await tx.select({
          total: sql<number>`count(*)`,
          matched: sql<number>`sum(case when ${invoices.receivingReportId} is not null then 1 else 0 end)`,
        })
          .from(invoices)
          .where(and(
            eq(invoices.companyId, tenant.id)
          ))
          .then(r => {
            const row = r[0];
            return row && row.total > 0 ? Math.round((row.matched / row.total) * 100 * 10) / 10 : null;
          });

        const wasteLossTotal = await tx.select({
          total: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
        })
          .from(inventoryWaste)
          .where(and(
            eq(inventoryWaste.companyId, tenant.id),
            ...(branchId ? [eq(inventoryWaste.branchId, branchId)] : []),
            gte(inventoryWaste.recordedAt, currentMonthStart),
            sql`${inventoryWaste.reason} NOT IN ('STAFF', 'COURTESY')`,
            wasteLossEligible
          ))
          .then(r => r[0]?.total || 0);

        const topExpiring = branchId
          ? await tx.select({
              id: inventoryBatches.id,
              itemId: inventoryBatches.itemId,
              itemName: inventoryItems.name,
              lotNumber: inventoryBatches.lotNumber,
              expirationDate: inventoryBatches.expirationDate,
              currentQuantity: inventoryBatches.currentQuantity,
              unit: inventoryItems.unit,
              branchId: inventoryBatches.branchId,
              branchName: branches.name,
            })
            .from(inventoryBatches)
            .leftJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
            .leftJoin(branches, eq(inventoryBatches.branchId, branches.id))
            .where(and(
              eq(inventoryBatches.branchId, branchId),
              eq(inventoryBatches.status, 'AVAILABLE'),
              sql`${inventoryBatches.expirationDate} IS NOT NULL`,
              sql`${inventoryBatches.expirationDate} >= now()`
            ))
            .orderBy(inventoryBatches.expirationDate)
            .limit(5)
          : await tx.select({
              id: inventoryBatches.id,
              itemId: inventoryBatches.itemId,
              itemName: inventoryItems.name,
              lotNumber: inventoryBatches.lotNumber,
              expirationDate: inventoryBatches.expirationDate,
              currentQuantity: inventoryBatches.currentQuantity,
              unit: inventoryItems.unit,
              branchId: inventoryBatches.branchId,
              branchName: branches.name,
            })
            .from(inventoryBatches)
            .leftJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
            .leftJoin(branches, eq(inventoryBatches.branchId, branches.id))
            .where(and(
              eq(branches.companyId, tenant.id),
              eq(inventoryBatches.status, 'AVAILABLE'),
              sql`${inventoryBatches.expirationDate} IS NOT NULL`,
              sql`${inventoryBatches.expirationDate} >= now()`
            ))
            .orderBy(inventoryBatches.expirationDate)
            .limit(10);

        let attribution: {
          stockValueByBranch: { branchId: string; branchName: string; value: number }[];
          alertsByBranch: { branchId: string; branchName: string; value: number }[];
          wasteLossByBranch: { branchId: string; branchName: string; value: number }[];
        } | undefined;

        if (!branchId) {
          const topN = (q: Promise<{ branchId: string; branchName: string; value: number }[]>) =>
            q.then((rows) => rows.slice(0, 3));

          const [stockValueByBranch, alertsByBranch, wasteLossByBranch] = await Promise.all([
            topN(
              tx.select({
                branchId: inventoryBatches.branchId,
                branchName: branches.name,
                value: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0)`,
              })
                .from(inventoryBatches)
                .innerJoin(branches, eq(inventoryBatches.branchId, branches.id))
                .where(and(
                  eq(branches.companyId, tenant.id),
                  eq(inventoryBatches.status, 'AVAILABLE')
                ))
                .groupBy(inventoryBatches.branchId, branches.name)
                .orderBy(sql`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0) desc`)
            ),
            topN(
              tx.select({
                branchId: inventoryAlerts.branchId,
                branchName: branches.name,
                value: sql<number>`count(*)`,
              })
                .from(inventoryAlerts)
                .innerJoin(branches, eq(inventoryAlerts.branchId, branches.id))
                .where(and(
                  eq(inventoryAlerts.companyId, tenant.id),
                  eq(inventoryAlerts.status, 'ACTIVE')
                ))
                .groupBy(inventoryAlerts.branchId, branches.name)
                .orderBy(sql`count(*) desc`)
            ),
            topN(
              tx.select({
                branchId: inventoryWaste.branchId,
                branchName: branches.name,
                value: sql<number>`coalesce(sum(${inventoryWaste.totalLoss}), 0)`,
              })
                .from(inventoryWaste)
                .innerJoin(branches, eq(inventoryWaste.branchId, branches.id))
                .where(and(
                  eq(inventoryWaste.companyId, tenant.id),
                  gte(inventoryWaste.recordedAt, currentMonthStart),
                  sql`${inventoryWaste.reason} NOT IN ('STAFF', 'COURTESY')`,
                  wasteLossEligible
                ))
                .groupBy(inventoryWaste.branchId, branches.name)
                .orderBy(sql`coalesce(sum(${inventoryWaste.totalLoss}), 0) desc`)
            ),
          ]);

          attribution = { stockValueByBranch, alertsByBranch, wasteLossByBranch };
        }

        return {
          totalProducts,
          activeAlertsCount,
          totalStockValue,
          branchesWithStock,
          stockByCategory,
          recentMovements,
          topLowStock,
          threeWayMatchRate,
          wasteLossTotal,
          topExpiring,
          attribution,
        };
      }
    );

    const wasteLossRatio = totalStockValue > 0 ? Math.round((wasteLossTotal / totalStockValue) * 100 * 10) / 10 : null;

    // Task 2 plan loteprod-gaps (§5.4): lotes vencidos con stock aún sin merma
    // registrada — pendiente obligatorio visible en el dashboard.
    const expiredWastePendingCount = await ExpirationAlertService.getExpiredWastePendingCount(
      tenant.id,
      branchId || null
    );

    // Task 5 plan-loteprod-gaps (§6.4): producto cocinado que sigue en línea.
    const holdTime = await HoldTimeService.getCounts(tenant.id, branchId || null);

    const { openShortfallsCount } = await getOpenShortfallsSummary(
      tenant.id,
      branchId ?? undefined,
    );

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      totalProducts,
      activeAlertsCount,
      openShortfallsCount,
      totalStockValue,
      branchesWithStock,
      threeWayMatchRate,
      wasteLossRatio,
      expiredWastePendingCount,
      holdTimeExpiringSoonCount: holdTime.expiringSoon,
      holdTimeExpiredPendingCount: holdTime.expiredPending,
      stockByCategory,
      recentMovements,
      topLowStock,
      topExpiring,
      attribution,
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Failed to fetch dashboard data", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
