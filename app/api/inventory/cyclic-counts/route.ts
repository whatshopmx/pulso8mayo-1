import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasPermission } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import {
  getCyclicCountConfig,
  previewCyclicCount,
  updateCyclicCountConfig,
} from "@/lib/services/cyclic-count-service";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cadenceSchema = z.enum([
  "DAILY",
  "TWICE_WEEKLY",
  "WEEKLY",
  "MONTHLY",
  "OFF",
]);

const updateSchema = z
  .object({
    enabled: z.boolean().optional(),
    classACadence: cadenceSchema.optional(),
    classBCadence: cadenceSchema.optional(),
    classCCadence: cadenceSchema.optional(),
    lookbackDays: z.number().int().positive().optional(),
    maxDailyCritical: z.number().int().positive().optional(),
    reason: z.string().max(500).optional(),
  })
  .refine(
    (data) =>
      data.enabled !== undefined ||
      data.classACadence !== undefined ||
      data.classBCadence !== undefined ||
      data.classCCadence !== undefined ||
      data.lookbackDays !== undefined ||
      data.maxDailyCritical !== undefined,
    { message: "Envía al menos un campo de configuración para actualizar." },
  );

/**
 * INV-CTL-06: GET configuración por empresa y, si llega `branchId`, preview
 * de SKU debidos para esa sucursal/fecha de negocio.
 */
export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "inventory", "read")) {
    throw ApiError.forbidden("No tienes permisos para consultar conteos cíclicos.");
  }

  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const requestedBusinessDate = searchParams.get("businessDate") || undefined;
  const config = await getCyclicCountConfig(auth.tenantId);

  let preview = null;
  if (requestedBranchId) {
    if (!UUID_RE.test(requestedBranchId)) {
      throw ApiError.badRequest("branchId no es un identificador de sucursal válido.");
    }
    const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
    if (scope.kind === "NONE") {
      throw ApiError.forbidden("Tu rol no tiene alcance sobre sucursales.");
    }
    if (scope.kind === "BRANCH" && scope.branchId !== requestedBranchId) {
      throw ApiError.forbidden("Solo puedes previsualizar el conteo cíclico de tu sucursal.");
    }
    preview = await previewCyclicCount({
      companyId: auth.tenantId,
      branchId: requestedBranchId,
      businessDate: requestedBusinessDate,
    });
  }

  return ApiHandler.success({ config, preview });
});

/**
 * INV-CTL-06: actualiza la configuración por empresa. Registra `updated_by` y
 * audita el cambio en `config_change_logs` dentro de la misma transacción.
 */
export const PUT = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "inventory", "update")) {
    throw ApiError.forbidden("No tienes permisos para configurar conteos cíclicos.");
  }
  if (resolveBranchScope(auth.user.role, auth.user.branchId).kind === "NONE") {
    throw ApiError.forbidden("Tu usuario no tiene una sucursal o alcance válido.");
  }

  const raw = await req.json().catch(() => null);
  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Configuración de conteos cíclicos inválida.", {
      issues: parsed.error.issues,
    });
  }

  const config = await updateCyclicCountConfig({
    companyId: auth.tenantId,
    actorId: auth.user.id,
    ...parsed.data,
  });

  return ApiHandler.success({ config });
});
