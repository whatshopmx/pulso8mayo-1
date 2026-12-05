import { NextRequest } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { InventoryReportsService } from "@/lib/services/inventory-reports-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";

/**
 * GET /api/inventory/purchase-orders/suggestions?branchId=...
 *
 * Retorna las sugerencias de compra de insumos calculadas contra los par levels
 * configurados y el consumo histórico de la sucursal (finzasordenes.md §3 / Módulo 1).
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

    const report = await InventoryReportsService.getParLevelReport(branchId);
    const suggestions = report.rows.filter((r) => r.suggestedOrderQty > 0);

    return ApiHandler.success({
      branchId,
      totalBelowPar: report.belowParCount,
      suggestions,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
