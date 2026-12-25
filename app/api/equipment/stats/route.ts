import { NextRequest } from "next/server";
import { equipmentService } from "@/lib/services/equipment-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany } from "@/lib/branch-scope";
import { resolveEquipmentScope } from "@/lib/equipment/scope";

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
    const requested = searchParams.get("branchId");
    const all = requested === "ALL" || requested === "all";
    const scope = resolveEquipmentScope(user.role, user.branchId, all ? null : requested ?? tenant.branchId ?? null);
    if (scope.kind === "NONE") return ApiHandler.success({total:0,disposed:0,active:0,underMaintenance:0,outOfOrder:0,critical:0,byType:{}});
    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : null;

    if (requested && !all && effectiveBranchId && requested !== effectiveBranchId) {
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
