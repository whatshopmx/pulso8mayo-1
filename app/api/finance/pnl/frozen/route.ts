import { NextRequest } from "next/server";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasActorPermission } from "@/lib/permissions";
import { readFrozenPeriodPnL } from "@/lib/services/frozen-pnl-service";

/**
 * GET /api/finance/pnl/frozen?year=2026&month=11[&version=1] (FIN-02.b)
 * Lee el P&L congelado del período cerrado sin recalcular contra datos operativos.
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
    throw ApiError.forbidden("No tienes permisos para consultar el P&L congelado.");
  }
  const { searchParams } = new URL(req.url);
  const year = Number(searchParams.get("year"));
  const month = Number(searchParams.get("month"));
  const versionRaw = searchParams.get("version");
  const version = versionRaw ? Number(versionRaw) : undefined;

  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw ApiError.badRequest("year y month válidos son obligatorios.");
  }

  const frozen = await readFrozenPeriodPnL({
    companyId: auth.tenantId,
    year,
    month,
    version: Number.isInteger(version) ? version : undefined,
  });

  return ApiHandler.success({ frozen });
});
