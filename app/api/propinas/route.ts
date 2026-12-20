import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  calculatePropinasDistribution,
  getPropinasHistory,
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

const createPropinasSchema = z.object({
  branchId: z.string().uuid("La sucursal es inválida."),
  businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Formato de fecha inválido (YYYY-MM-DD)."),
  shift: z.enum(["MATUTINO", "VESPERTINO", "COMPLETO"]),
  totalPoolCents: z.number().int().positive("El pozo de propinas debe ser mayor a cero."),
});

export async function GET(req: NextRequest) {
  try {
    const tenant = await requireTenant();
    if (!tenant.id) {
      throw ApiError.badRequest("No hay una empresa seleccionada.");
    }
    const { user } = await requireAuth();
    if (!PROPINAS_READ_ROLES.has(user.role)) {
      throw ApiError.forbidden("No tienes permisos para consultar el historial de propinas.");
    }

    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;
    const scope = resolveBranchScope(user.role as Role, user.branchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return ApiHandler.success([]);
    }

    let effectiveBranchId: string | undefined;
    if (scope.kind === "BRANCH") {
      await assertBranchOfCompany(tenant.id, scope.branchId);
      effectiveBranchId = scope.branchId;
    }

    const history = await getPropinasHistory(tenant.id, effectiveBranchId);
    return ApiHandler.success(history);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const tenant = await requireTenant();
    if (!tenant.id) {
      throw ApiError.badRequest("No hay una empresa seleccionada.");
    }
    const { user } = await requireAuth();
    if (!PROPINAS_WRITE_ROLES.has(user.role)) {
      throw ApiError.forbidden("No tienes permisos para registrar distribuciones de propinas.");
    }

    const body = await req.json();
    const data = createPropinasSchema.parse(body);

    const effectiveBranchId = enforceBranchScope(user.role as Role, user.branchId, data.branchId);
    if (!effectiveBranchId || effectiveBranchId !== data.branchId) {
      throw ApiError.forbidden("Solo puedes registrar propinas en tu sucursal.");
    }
    await assertBranchOfCompany(tenant.id, effectiveBranchId);

    const result = await calculatePropinasDistribution({
      companyId: tenant.id,
      branchId: effectiveBranchId,
      businessDate: data.businessDate,
      shift: data.shift,
      totalPoolCents: data.totalPoolCents,
      registeredBy: user.id,
    });

    return ApiHandler.success(result);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
