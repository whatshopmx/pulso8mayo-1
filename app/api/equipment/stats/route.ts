import { NextRequest } from "next/server";
import { equipmentService } from "@/lib/services/equipment-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";

export async function GET(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!tenant.id) {
      return ApiHandler.error(new Error("Unauthorized"), 401);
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
