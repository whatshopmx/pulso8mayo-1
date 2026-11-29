import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import {
  VALID_MAINTENANCE_FREQUENCIES,
  VALID_MAINTENANCE_TYPES,
} from "@/lib/services/maintenance-schedule-rules";
import {
  createMaintenanceSchedule,
  listMaintenanceSchedules,
  updateMaintenanceSchedule,
} from "@/lib/services/maintenance-schedule-service";

const ROLES_PROGRAMAR: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
]);

const createSchema = z.object({
  branchId: z.string().uuid(),
  equipmentId: z.string().uuid(),
  maintenanceType: z.enum(VALID_MAINTENANCE_TYPES),
  frequency: z.enum(VALID_MAINTENANCE_FREQUENCIES),
  customDays: z.number().int().min(1).max(3650).nullable().optional(),
  tasks: z.array(z.string().min(1)).min(1),
  estimatedDurationMinutes: z.number().int().min(1).nullable().optional(),
  preferredDayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  preferredTimeOfDay: z.string().nullable().optional(),
  nextScheduledDate: z.string().min(1),
  zone: z.string().max(120).nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  effectiveFrom: z.string().nullable().optional(),
  effectiveUntil: z.string().nullable().optional(),
  providerType: z.enum(["INTERNAL", "EXTERNAL", "CERTIFIED"]).optional(),
  defaultProviderId: z.string().nullable().optional(),
  workflowTemplateId: z.string().nullable().optional(),
});

const patchSchema = z.object({
  scheduleId: z.string().uuid(),
  branchId: z.string().uuid(),
  maintenanceType: z.enum(VALID_MAINTENANCE_TYPES).optional(),
  frequency: z.enum(VALID_MAINTENANCE_FREQUENCIES).optional(),
  customDays: z.number().int().min(1).max(3650).nullable().optional(),
  tasks: z.array(z.string().min(1)).min(1).optional(),
  estimatedDurationMinutes: z.number().int().min(1).nullable().optional(),
  preferredDayOfWeek: z.number().int().min(0).max(6).nullable().optional(),
  preferredTimeOfDay: z.string().nullable().optional(),
  nextScheduledDate: z.string().optional(),
  zone: z.string().max(120).nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  effectiveFrom: z.string().nullable().optional(),
  effectiveUntil: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

function parseIsoDate(raw: string | null | undefined, field: string): Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) {
    throw ApiError.badRequest(`Fecha inválida en ${field}: ${raw}`);
  }
  return d;
}

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const equipmentId = searchParams.get("equipmentId") || undefined;
  const activeOnly = searchParams.get("activeOnly") === "true";

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ schedules: [] });
  }

  const schedules = await listMaintenanceSchedules({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
    equipmentId,
    activeOnly,
  });

  return ApiHandler.success({ schedules });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!ROLES_PROGRAMAR.has(auth.user.role)) {
    throw ApiError.forbidden("No tienes permisos para programar recurrencias de mantenimiento.");
  }

  const raw = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de recurrencia inválidos.", {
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
    throw ApiError.forbidden("Solo puedes programar recurrencias en tu sucursal.");
  }

  const nextScheduledDate = parseIsoDate(data.nextScheduledDate, "nextScheduledDate");
  if (!nextScheduledDate) {
    throw ApiError.badRequest("nextScheduledDate es obligatoria.");
  }

  const schedule = await createMaintenanceSchedule({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    equipmentId: data.equipmentId,
    maintenanceType: data.maintenanceType,
    frequency: data.frequency,
    customDays: data.customDays ?? null,
    tasks: data.tasks,
    estimatedDurationMinutes: data.estimatedDurationMinutes ?? null,
    preferredDayOfWeek: data.preferredDayOfWeek ?? null,
    preferredTimeOfDay: data.preferredTimeOfDay ?? null,
    nextScheduledDate,
    zone: data.zone ?? null,
    assigneeId: data.assigneeId ?? null,
    effectiveFrom: parseIsoDate(data.effectiveFrom, "effectiveFrom"),
    effectiveUntil: parseIsoDate(data.effectiveUntil, "effectiveUntil"),
    providerType: data.providerType,
    defaultProviderId: data.defaultProviderId ?? null,
    workflowTemplateId: data.workflowTemplateId ?? null,
    actorId: auth.user.id,
  });

  return ApiHandler.success({ schedule });
});

export const PATCH = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!ROLES_PROGRAMAR.has(auth.user.role)) {
    throw ApiError.forbidden("No tienes permisos para actualizar recurrencias de mantenimiento.");
  }

  const raw = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de actualización inválidos.", {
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
    throw ApiError.forbidden("Solo puedes editar recurrencias de tu sucursal.");
  }

  const schedule = await updateMaintenanceSchedule({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    scheduleId: data.scheduleId,
    actorId: auth.user.id,
    patch: {
      maintenanceType: data.maintenanceType,
      frequency: data.frequency,
      customDays: data.customDays,
      tasks: data.tasks,
      estimatedDurationMinutes: data.estimatedDurationMinutes,
      preferredDayOfWeek: data.preferredDayOfWeek,
      preferredTimeOfDay: data.preferredTimeOfDay,
      nextScheduledDate: data.nextScheduledDate
        ? parseIsoDate(data.nextScheduledDate, "nextScheduledDate") ?? undefined
        : undefined,
      zone: data.zone,
      assigneeId: data.assigneeId,
      effectiveFrom:
        data.effectiveFrom !== undefined
          ? parseIsoDate(data.effectiveFrom, "effectiveFrom")
          : undefined,
      effectiveUntil:
        data.effectiveUntil !== undefined
          ? parseIsoDate(data.effectiveUntil, "effectiveUntil")
          : undefined,
      isActive: data.isActive,
    },
  });

  return ApiHandler.success({ schedule });
});
