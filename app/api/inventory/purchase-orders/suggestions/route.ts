import { NextRequest } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";

/**
 * GET /api/inventory/purchase-orders/suggestions?branchId=...
 *
 * Retorna las sugerencias de compra de insumos unificadas vía
 * `SuggestedOrderService.calculate` (INV-05 + descuento de OCs abiertas y
 * transferencias `IN_TRANSIT`, consistente con `/api/inventory/suggested-orders`).
 */
export async function GET(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;

    const canRead =
      role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role, functionalProfile: user.functionalProfile },
            "purchase-orders",
            "read",
          )
        : hasPermission(role, "inventory", "read");

    if (!canRead) {
      throw ApiError.forbidden("No tienes permisos para consultar sugerencias de inventario.");
    }

    const { searchParams } = new URL(req.url);
    const branchId = enforceBranchScope(role, user.branchId, searchParams.get("branchId"));

    if (!branchId) {
      throw ApiError.badRequest("El parámetro branchId es requerido.");
    }

    await assertBranchOfCompany(tenantId, branchId);

    const calculated = await SuggestedOrderService.calculate(tenantId, branchId);
    const suggestions = calculated.map((row) => ({
      ...row,
      suggestedOrderQty: row.suggestedQty,
    }));

    return ApiHandler.success({
      branchId,
      totalBelowPar: suggestions.length,
      suggestions,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
