import { NextRequest } from "next/server";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { isApiError } from "@/lib/api/error";
import { TreasuryService } from "@/lib/services/treasury-service";
import { resolveBranchScope } from "@/lib/branch-scope";

/**
 * GET /api/finance/treasury/service-orders/unpaid
 *
 * Espejo de `treasury/invoices/unpaid` y `treasury/expenses/unpaid` para la
 * pestaña de Órdenes de Servicio del modal de corridas de pago.
 */
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;

    const { ctx } = await requirePermissionApi("reports", "read", {
      classification: "FINANCIAL",
      targetBranchId: requestedBranchId,
      audit: { action: "READ", req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return ApiHandler.success([]);
    }
    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : requestedBranchId ?? null;

    const orders = await TreasuryService.getUnpaidServiceOrders(ctx.userCompanyId, effectiveBranchId);

    return ApiHandler.success(orders);
  } catch (error: unknown) {
    if (isApiError(error)) return ApiHandler.error(error, error.statusCode);
    return ApiHandler.error(error);
  }
}
