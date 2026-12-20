import { withRoleAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import {
  getSalesSummary,
  getChannelBreakdown,
  getDailySalesTrend,
} from "@/lib/services/sales-analytics-service";

/**
 * Mismos roles que el resto de Ventas y Finanzas: `EMPLEADO` y `READONLY`
 * quedan fuera. La razón está escrita en `app/api/sales/cuts/route.ts`.
 */
const ROLES_VENTAS = ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"] as const;

export const GET = withRoleAuth([...ROLES_VENTAS], async (req, { auth }) => {
  try {
    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || null;
    const startDate = searchParams.get("startDate") || undefined;
    const endDate = searchParams.get("endDate") || undefined;

    const scope = resolveBranchScope(
      auth.user.role as Role,
      auth.user.branchId ?? auth.branchId,
      requestedBranchId
    );
    if (
      scope.kind === "NONE" ||
      (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId)
    ) {
      throw ApiError.forbidden("No tienes permiso para consultar analítica de ventas de otra sucursal.");
    }

    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
    if (effectiveBranchId) {
      await assertBranchOfCompany(auth.tenantId, effectiveBranchId);
    }

    const filter = {
      companyId: auth.tenantId,
      branchId: effectiveBranchId,
      startDate,
      endDate,
    };

    const [summary, channelBreakdown, trend] = await Promise.all([
      getSalesSummary(filter),
      getChannelBreakdown(filter),
      getDailySalesTrend(filter),
    ]);

    return ApiHandler.success({
      summary,
      channelBreakdown,
      trend,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
});
