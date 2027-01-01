import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError, isApiError } from "@/lib/api/error";
import { hasPermission } from "@/lib/permissions";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { InventoryKpiService } from "@/lib/services/inventory-kpi-service";

const uuidSchema = z.string().uuid();
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const querySchema = z.object({
  branchId: uuidSchema.optional(),
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
});

function isRealIsoDate(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function shiftIsoDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * INV-CTL-08: KPIs de control de inventario (merma/compras, rotación y días en
 * mano) para una sucursal y período. Exige alcance de sucursal y declara
 * explícitamente los faltantes de datos.
 */
export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "inventory", "read")) {
    throw ApiError.forbidden("No tienes permisos para consultar los KPIs de inventario.");
  }

  const { searchParams } = new URL(req.url);
  const parsed = querySchema.safeParse({
    branchId: searchParams.get("branchId") || undefined,
    startDate: searchParams.get("startDate") || undefined,
    endDate: searchParams.get("endDate") || undefined,
  });
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de control de inventario inválidos.", {
      issues: parsed.error.issues,
    });
  }

  const requestedBranchId = parsed.data.branchId;
  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    throw ApiError.forbidden("Tu usuario no tiene una sucursal o alcance válido.");
  }
  if (
    requestedBranchId &&
    scope.kind === "BRANCH" &&
    requestedBranchId !== scope.branchId
  ) {
    throw ApiError.forbidden("Solo puedes consultar los KPIs de tu sucursal.");
  }
  if (scope.kind === "ALL") {
    throw ApiError.badRequest("Selecciona una sucursal para consultar los KPIs de inventario.");
  }

  const branchId = scope.branchId;
  try {
    await assertBranchOfCompany(auth.tenantId, branchId);
  } catch (error) {
    if (isApiError(error) && error.statusCode === 400) {
      throw ApiError.notFound("Sucursal no encontrada.");
    }
    throw error;
  }

  const today = new Date().toISOString().slice(0, 10);
  const endDate = parsed.data.endDate ?? today;
  const startDate = parsed.data.startDate ?? shiftIsoDate(endDate, -29);
  if (!isRealIsoDate(startDate) || !isRealIsoDate(endDate)) {
    throw ApiError.badRequest("Las fechas deben ser fechas válidas con formato YYYY-MM-DD.");
  }
  if (startDate > endDate) {
    throw ApiError.badRequest("La fecha de inicio debe ser anterior o igual a la fecha de fin.");
  }

  const report = await InventoryKpiService.getControlKpis({
    companyId: auth.tenantId,
    branchId,
    startDate,
    endDate,
  });

  return ApiHandler.success({ report });
});
