import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  getPropinaDetail,
  markPropinaDisbursed,
} from "@/lib/services/propinas-service";

const PROPINAS_READ_ROLES: ReadonlySet<string> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "FINANZAS",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

const PROPINAS_WRITE_ROLES: ReadonlySet<string> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "FINANZAS",
  "GERENTE",
  "SUPERVISOR",
]);

const patchSchema = z.object({
  status: z.literal("DISBURSED"),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const tenant = await requireTenant();
    if (!tenant.id) {
      throw ApiError.badRequest("No hay una empresa seleccionada.");
    }
    const { user } = await requireAuth();
    if (!PROPINAS_READ_ROLES.has(user.role)) {
      throw ApiError.forbidden("No tienes permisos para consultar el desglose de propinas.");
    }

    const detail = await getPropinaDetail(tenant.id, id);
    if (!detail) {
      throw ApiError.notFound("Distribución de propinas no encontrada.");
    }

    const scope = resolveBranchScope(user.role as Role, user.branchId, detail.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== detail.branchId)) {
      throw ApiError.forbidden("Solo puedes consultar propinas de tu sucursal.");
    }

    return ApiHandler.success(detail);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params;
    const tenant = await requireTenant();
    if (!tenant.id) {
      throw ApiError.badRequest("No hay una empresa seleccionada.");
    }
    const { user } = await requireAuth();
    if (!PROPINAS_WRITE_ROLES.has(user.role)) {
      throw ApiError.forbidden("No tienes permisos para marcar propinas como pagadas.");
    }

    const body = await req.json();
    patchSchema.parse(body);

    const detail = await getPropinaDetail(tenant.id, id);
    if (!detail) {
      throw ApiError.notFound("Distribución de propinas no encontrada.");
    }

    const effectiveBranchId = enforceBranchScope(user.role as Role, user.branchId, detail.branchId);
    if (!effectiveBranchId || effectiveBranchId !== detail.branchId) {
      throw ApiError.forbidden("Solo puedes actualizar propinas de tu sucursal.");
    }
    await assertBranchOfCompany(tenant.id, effectiveBranchId);

    const updated = await markPropinaDisbursed(tenant.id, id);
    if (!updated) {
      throw ApiError.notFound("Distribución de propinas no encontrada.");
    }

    return ApiHandler.success(updated);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
