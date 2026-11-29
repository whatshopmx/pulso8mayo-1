import { NextRequest } from "next/server";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { isApiError } from "@/lib/api/error";
import { TreasuryService } from "@/lib/services/treasury-service";
import { resolveBranchScope } from "@/lib/branch-scope";

/**
 * GET /api/finance/treasury/expenses/unpaid — espejo de
 * `treasury/invoices/unpaid`, para el tab de gastos operativos del modal de
 * la corrida de pago.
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

    const expenses = await TreasuryService.getUnpaidApprovedExpenses(ctx.userCompanyId, effectiveBranchId);

    return ApiHandler.success(expenses);
  } catch (error: unknown) {
    if (isApiError(error)) return ApiHandler.error(error, error.statusCode);
    return ApiHandler.error(error);
  }
}
