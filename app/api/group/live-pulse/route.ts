import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { businessDateIso } from "@/lib/business-date";
import { LiveCommandService } from "@/lib/services/live-command-service";
import type { Role } from "@/lib/permissions";

const LIVE_PULSE_READ_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

/**
 * GET /api/group/live-pulse?branchId=
 *
 * Feed en tiempo real para el Centro de Control de Red ("En Vivo"):
 * consolidado de aperturas a tiempo, cobertura de turnos RH, temperaturas NOM-251,
 * ventas del día y alertas de rush para las 3 a 15 sucursales.
 */
export const GET = withTenantAuth(async (req, { auth }) => {
  const role = auth.user.role as Role;
  if (!LIVE_PULSE_READ_ROLES.has(role)) {
    return ApiHandler.error(
      ApiError.forbidden("No tienes permisos para consultar el pulso operativo en vivo.")
    );
  }

  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId");

  const scope = resolveBranchScope(role, auth.user.branchId, requestedBranchId);

  if (scope.kind === "NONE") {
    return ApiHandler.success({
      businessDate: businessDateIso(),
      totalBranches: 0,
      openBranchesCount: 0,
      openRatePercent: 0,
      staffActiveNow: 0,
      staffAttendanceRate: null,
      salesTodayCents: 0,
      criticalAlertsCount: 0,
      branches: [],
      rushAlerts: [],
    });
  }

  if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
    return ApiHandler.error(
      ApiError.forbidden("No tienes permisos para consultar el pulso en vivo de otra sucursal.")
    );
  }

  const targetBranchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
  if (targetBranchId) {
    await assertBranchOfCompany(auth.tenantId, targetBranchId);
  }

  const livePulse = await LiveCommandService.getLivePulse(auth.tenantId, targetBranchId);

  return ApiHandler.success(livePulse);
});
