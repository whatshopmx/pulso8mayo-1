import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasPermission } from "@/lib/permissions";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import {
  listBranchParConfigs,
  upsertBranchParConfig,
} from "@/lib/services/branch-par-config-service";

const parByDaySchema = z
  .object({
    mon: z.number().min(0).optional(),
    tue: z.number().min(0).optional(),
    wed: z.number().min(0).optional(),
    thu: z.number().min(0).optional(),
    fri: z.number().min(0).optional(),
    sat: z.number().min(0).optional(),
    sun: z.number().min(0).optional(),
  })
  .strict();

const upsertSchema = z.object({
  branchId: z.string().uuid(),
  itemId: z.string().uuid(),
  minLevel: z.number().min(0),
  maxLevel: z.number().min(0).nullable().optional(),
  parLevel: z.number().min(0).nullable().optional(),
  parByDay: parByDaySchema.nullable().optional(),
  leadTimeDays: z.number().int().min(0).max(365).nullable().optional(),
  safetyStockQty: z.number().min(0).nullable().optional(),
  targetCoverDays: z.number().int().min(1).max(365).nullable().optional(),
  reason: z.string().max(500).optional(),
});

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "inventory", "read")) {
    throw ApiError.forbidden("No tienes permisos para consultar parámetros PAR.");
  }

  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE" || scope.kind === "ALL") {
    throw ApiError.badRequest("Selecciona una sucursal para consultar parámetros PAR/min-max.");
  }

  const configs = await listBranchParConfigs({
    companyId: auth.tenantId,
    branchId: scope.branchId,
  });

  return ApiHandler.success({ branchId: scope.branchId, configs });
});

export const PUT = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role, "inventory", "update")) {
    throw ApiError.forbidden("No tienes permisos para configurar parámetros PAR.");
  }

  const raw = await req.json().catch(() => null);
  const parsed = upsertSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros PAR/min-max inválidos.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(
    auth.user.role,
    auth.user.branchId,
    data.branchId,
  );
  if (effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes configurar parámetros PAR en tu sucursal.");
  }

  const config = await upsertBranchParConfig({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    itemId: data.itemId,
    minLevel: data.minLevel,
    maxLevel: data.maxLevel ?? null,
    parLevel: data.parLevel ?? null,
    parByDay: data.parByDay ?? null,
    leadTimeDays: data.leadTimeDays ?? null,
    safetyStockQty: data.safetyStockQty ?? null,
    targetCoverDays: data.targetCoverDays ?? null,
    actorId: auth.user.id,
    reason: data.reason,
  });

  return ApiHandler.success({ config });
});
