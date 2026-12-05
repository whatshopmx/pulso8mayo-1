import { NextRequest } from "next/server";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasActorPermission } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import { getPnLByCostCenter } from "@/lib/services/pnl-cost-center-service";

/**
 * GET /api/finance/pnl/cost-centers (FIN-03.b)
 * Reporte P&L por centro de costo por sucursal: cuadra exactamente con la
 * sucursal, conserva cobertura/procedencia/comisiones/caja chica y no prorratea
 * sin regla declarada.
 */
export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (
    !hasActorPermission(
      { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
      "financial-summary",
      "read",
      { requireFunctionalProfile: auth.user.functionalProfile !== undefined },
    )
  ) {
    throw ApiError.forbidden("No tienes permisos para consultar el P&L por centro de costo.");
  }

  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const startDate = searchParams.get("startDate") || undefined;
  const endDate = searchParams.get("endDate") || undefined;

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ period: null, branches: [] });
  }

  const report = await getPnLByCostCenter({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
    startDate,
    endDate,
  });

  return ApiHandler.success(report);
});
