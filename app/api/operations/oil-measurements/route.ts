import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import {
  listOilMeasurements,
  markOilMeasurementReplaced,
  recordOilMeasurement,
} from "@/lib/services/oil-measurement-service";
import { notifyOilOutOfRange } from "@/lib/services/operations-whatsapp-alerts";

const createSchema = z.object({
  branchId: z.string().uuid(),
  equipmentId: z.string().uuid().nullable().optional(),
  stationName: z.string().min(1).max(120),
  readingValue: z.number().min(0),
  unit: z.enum(["TPM_PERCENT", "TEST_STRIP_LEVEL", "COLOR_SCALE"]).default("TPM_PERCENT"),
  maxAllowedValue: z.number().positive().nullable().optional(),
  oilReplaced: z.boolean().optional(),
  replacedBy: z.string().min(1).nullable().optional(),
  evidenceId: z.string().uuid().nullable().optional(),
  evidenceUrl: z.string().url().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const replaceSchema = z.object({
  measurementId: z.string().uuid(),
  branchId: z.string().uuid(),
  replacedBy: z.string().min(1).optional(),
  evidenceId: z.string().uuid().nullable().optional(),
  evidenceUrl: z.string().url().nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const equipmentId = searchParams.get("equipmentId") || undefined;
  const limitRaw = searchParams.get("limit");
  const limit = limitRaw ? parseInt(limitRaw, 10) : 50;

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ measurements: [] });
  }

  const measurements = await listOilMeasurements({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
    equipmentId,
    limit: Number.isFinite(limit) ? limit : 50,
  });

  return ApiHandler.success({ measurements });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (auth.user.role === "READONLY") {
    throw ApiError.forbidden("Los usuarios de solo lectura no pueden registrar mediciones de aceite.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Medición de aceite inválida.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(
    auth.user.role,
    auth.user.branchId,
    data.branchId,
  );
  if (!effectiveBranchId || effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes registrar mediciones de aceite en tu sucursal.");
  }

  const measurement = await recordOilMeasurement({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    equipmentId: data.equipmentId ?? null,
    stationName: data.stationName,
    readingValue: data.readingValue,
    unit: data.unit,
    maxAllowedValue: data.maxAllowedValue ?? null,
    oilReplaced: data.oilReplaced,
    replacedBy: data.replacedBy ?? null,
    evidenceId: data.evidenceId ?? null,
    evidenceUrl: data.evidenceUrl ?? null,
    notes: data.notes ?? null,
    measuredBy: auth.user.id,
  });

  if (measurement?.outOfRange && !measurement.oilReplaced) {
    void notifyOilOutOfRange({
      companyId: auth.tenantId,
      branchId: effectiveBranchId,
      stationName: measurement.stationName,
      readingValue: measurement.readingValue,
      unit: measurement.unit,
      maxAllowedValue: measurement.maxAllowedValue,
      actionRequired: measurement.actionRequired,
    });
  }

  return ApiHandler.success({ measurement });
});

export const PATCH = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (auth.user.role === "READONLY") {
    throw ApiError.forbidden("Los usuarios de solo lectura no pueden registrar recambios de aceite.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = replaceSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Datos de recambio de aceite inválidos.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(
    auth.user.role,
    auth.user.branchId,
    data.branchId,
  );
  if (!effectiveBranchId || effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes registrar recambio de aceite en tu sucursal.");
  }

  const measurement = await markOilMeasurementReplaced({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    measurementId: data.measurementId,
    replacedBy: data.replacedBy ?? auth.user.id,
    evidenceId: data.evidenceId ?? null,
    evidenceUrl: data.evidenceUrl ?? null,
    notes: data.notes ?? null,
  });

  return ApiHandler.success({ measurement });
});
