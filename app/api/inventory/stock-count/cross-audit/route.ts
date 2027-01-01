import { NextRequest } from "next/server";
import { z } from "zod";
import { eq, and } from "drizzle-orm";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { db } from "@/lib/db";
import { branches, inventoryItems, users } from "@/lib/db/schema";
import { selectCrossAuditPlan } from "@/lib/inventory/cross-audit";
import { StockCountService } from "@/lib/services/stock-count-service";
import { AuditService } from "@/lib/services/audit-service";

const CORPORATE_ROLES = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "AREA_MANAGER",
]);

const crossAuditSchema = z.object({
  branchId: z.string().uuid().optional(),
  sampleSize: z.number().int().min(1).max(10).optional(),
});

/**
 * POST /api/inventory/stock-count/cross-audit
 * Dispara una auditoría física cruzada aleatoria sobre los Top 10 SKUs críticos
 * (`A_CRITICAL`) garantizando separación de funciones (auditor ajeno a la sucursal).
 */
export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  const role = (auth.user.role || "").toUpperCase();
  if (!CORPORATE_ROLES.has(role)) {
    throw ApiError.forbidden(
      "Solo roles corporativos (OWNER, ADMIN, AREA_MANAGER) pueden programar auditorías cruzadas.",
    );
  }

  const raw = await req.json().catch(() => ({}));
  const parsed = crossAuditSchema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de auditoría cruzada inválidos.", {
      issues: parsed.error.issues,
    });
  }

  const [companyBranches, activeItems, companyUsers, recentHistory] = await Promise.all([
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(and(eq(branches.companyId, auth.tenantId), eq(branches.active, true))),
    db
      .select({
        id: inventoryItems.id,
        name: inventoryItems.name,
        sku: inventoryItems.sku,
        category: inventoryItems.category,
        lastCost: inventoryItems.lastCost,
        averageCost: inventoryItems.averageCost,
        isHighValue: inventoryItems.isHighValue,
      })
      .from(inventoryItems)
      .where(
        and(eq(inventoryItems.companyId, auth.tenantId), eq(inventoryItems.active, true)),
      ),
    db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        branchId: users.branchId,
      })
      .from(users)
      .where(eq(users.companyId, auth.tenantId)),
    StockCountService.getStockCountHistory(auth.tenantId).catch(() => []),
  ]);

  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const recentBranchIds = Array.from(
    new Set(
      recentHistory
        .filter((row) => {
          const ts = row.createdAt ? new Date(row.createdAt).getTime() : 0;
          return ts >= sevenDaysAgo && Boolean(row.branchId);
        })
        .map((row) => row.branchId as string),
    ),
  );

  const planResult = selectCrossAuditPlan({
    branches: companyBranches,
    items: activeItems.map((item) => ({
      id: item.id,
      name: item.name,
      sku: item.sku,
      category: item.category || "",
      periodCostCents: Math.round(
        Number(item.averageCost ?? item.lastCost ?? 0) * 100,
      ),
      isHighValue: item.isHighValue,
    })),
    auditors: companyUsers.map((u) => ({
      id: u.id,
      name: u.name || "Auditor",
      role: u.role || "",
      branchId: u.branchId ?? null,
    })),
    recentBranchIds,
    preferredBranchId: parsed.data.branchId ?? null,
    sampleSize: parsed.data.sampleSize ?? 5,
  });

  if (planResult.ok === false) {
    throw ApiError.badRequest(planResult.message, { code: planResult.code });
  }

  const { plan } = planResult;

  const created = await StockCountService.createStockCountInstance({
    companyId: auth.tenantId,
    branchId: plan.branch.id,
    assigneeId: plan.auditor.id,
    categories: plan.categories,
    highOnlyValue: true,
  });

  await AuditService.logEmployeeAction({
    userId: auth.user.id,
    performedBy: auth.user.id,
    action: "CREATE",
    entityType: "WORKFLOW_INSTANCE",
    entityId: created?.instance?.id,
    fieldName: "CROSS_AUDIT",
    newValue: {
      companyId: auth.tenantId,
      branchId: plan.branch.id,
      auditorId: plan.auditor.id,
      auditorRole: plan.auditor.role,
      categories: plan.categories,
      sampledSkuIds: plan.items.map((i) => i.id),
      separationOfDutiesVerified: true,
    },
  }).catch(() => undefined);

  return ApiHandler.success({
    instance: created.instance,
    plan,
  });
});
