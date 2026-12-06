import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import { hasPermission, type Role } from "@/lib/permissions";
import {
  freezeInventoryPeriodSnapshot,
  getFrozenInventoryPeriodSnapshot,
  listInventoryPeriodSnapshotVersions,
  reopenInventoryPeriodSnapshot,
} from "@/lib/services/inventory-period-snapshot-service";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("FREEZE"),
    branchId: z.string().uuid(),
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    closeReason: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("REOPEN"),
    branchId: z.string().uuid(),
    periodStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    periodEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    reason: z.string().min(10).max(500),
  }),
]);

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role as Role, "inventory", "read")) {
    throw ApiError.forbidden("No tienes permisos para consultar snapshots de inventario.");
  }
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId");
  const periodStart = searchParams.get("periodStart") ?? undefined;
  const periodEnd = searchParams.get("periodEnd") ?? undefined;
  const includeHistory = searchParams.get("includeHistory") === "true";
  const versionRaw = searchParams.get("version");
  const version = versionRaw ? Number(versionRaw) : undefined;

  if (!requestedBranchId) {
    throw ApiError.badRequest("branchId es obligatorio.");
  }

  const scope = resolveBranchScope(
    auth.user.role as never,
    auth.user.branchId,
    requestedBranchId,
  );
  if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== requestedBranchId)) {
    throw ApiError.forbidden("No tienes acceso a los snapshots de esa sucursal.");
  }

  if (includeHistory || !periodStart || !periodEnd) {
    const snapshots = await listInventoryPeriodSnapshotVersions({
      companyId: auth.tenantId,
      branchId: requestedBranchId,
      periodStart,
      periodEnd,
    });
    return ApiHandler.success({ snapshots });
  }

  const snapshot = await getFrozenInventoryPeriodSnapshot({
    companyId: auth.tenantId,
    branchId: requestedBranchId,
    periodStart,
    periodEnd,
    version: Number.isInteger(version) ? version : undefined,
  });

  return ApiHandler.success({ snapshot });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (!hasPermission(auth.user.role as Role, "inventory", "update")) {
    throw ApiError.forbidden("No tienes permisos para congelar o reabrir snapshots de inventario.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros inválidos para snapshot de inventario.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(
    auth.user.role as never,
    auth.user.branchId,
    data.branchId,
  );
  if (effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes operar snapshots de tu sucursal.");
  }

  if (data.action === "FREEZE") {
    const snapshot = await freezeInventoryPeriodSnapshot({
      companyId: auth.tenantId,
      branchId: effectiveBranchId,
      periodStart: data.periodStart,
      periodEnd: data.periodEnd,
      actorId: auth.user.id,
      actorRole: auth.user.role,
      closeReason: data.closeReason,
    });
    return ApiHandler.success({ snapshot });
  }

  const snapshot = await reopenInventoryPeriodSnapshot({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    periodStart: data.periodStart,
    periodEnd: data.periodEnd,
    actorId: auth.user.id,
    actorRole: auth.user.role,
    reason: data.reason,
  });
  return ApiHandler.success({ snapshot });
});
