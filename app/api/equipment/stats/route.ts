import { NextRequest } from "next/server";
import { equipmentService } from "@/lib/services/equipment-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";

const EQUIPMENT_STATS_READ_ROLES: ReadonlySet<string> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

export async function GET(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!tenant.id) {
      return ApiHandler.error(new Error("Unauthorized"), 401);
    }
    if (!EQUIPMENT_STATS_READ_ROLES.has(user.role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para consultar estadísticas de equipos."));
    }

    const { searchParams } = new URL(request.url);
    const requestedBranchId = searchParams.get("branchId") || tenant.branchId || null;
    const effectiveBranchId = enforceBranchScope(user.role, user.branchId, requestedBranchId);

    if (searchParams.get("branchId") && effectiveBranchId && searchParams.get("branchId") !== effectiveBranchId) {
      return ApiHandler.error(ApiError.forbidden("No tienes acceso a estadísticas de otra sucursal."));
    }
    if (effectiveBranchId) {
      await assertBranchOfCompany(tenant.id, effectiveBranchId);
    }

    const stats = await equipmentService.getEquipmentStats(effectiveBranchId, tenant.id);

    return ApiHandler.success(stats);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
