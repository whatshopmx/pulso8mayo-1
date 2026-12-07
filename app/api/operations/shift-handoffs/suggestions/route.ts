import { NextRequest } from "next/server";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import { getSuggestedHandoffItems } from "@/lib/services/shift-handoff-service";

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId");
  if (!requestedBranchId || requestedBranchId === "all") {
    throw ApiError.badRequest("Selecciona una sucursal específica para sugerir pendientes.");
  }

  const effectiveBranchId = enforceBranchScope(
    auth.user.role,
    auth.user.branchId,
    requestedBranchId,
  );
  if (effectiveBranchId !== requestedBranchId) {
    throw ApiError.forbidden("Solo puedes consultar pendientes de tu sucursal.");
  }

  await assertBranchOfCompany(auth.tenantId, effectiveBranchId);

  const result = await getSuggestedHandoffItems({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    fallbackOwnerId: auth.user.id,
  });

  return ApiHandler.success(result);
});
