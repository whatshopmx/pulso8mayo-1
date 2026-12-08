import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import {
  closeCorrectivePlan,
  getCorrectivePlanHistory,
  reopenCorrectivePlan,
} from "@/lib/services/corrective-plan-service";

const ROLES_LECTURA: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

const ROLES_GESTION: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
]);

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CLOSE"),
    actionSummary: z.string().min(4).max(1000),
    evidenceId: z.string().uuid(),
    verifierId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal("REOPEN"),
    reason: z.string().min(10).max(500),
  }),
]);

export const GET = withTenantAuth(async (_req: NextRequest, { auth, params }) => {
  if (!ROLES_LECTURA.has(auth.user.role)) {
    throw ApiError.forbidden("No tienes permisos para consultar planes correctivos.");
  }
  const { id } = await params;
  const history = await getCorrectivePlanHistory({
    companyId: auth.tenantId,
    planId: id,
  });
  const planBranchId = (history as any)?.plan?.branchId;
  const effectiveBranch = enforceBranchScope(auth.user.role, auth.user.branchId, planBranchId);
  if (effectiveBranch && planBranchId && effectiveBranch !== planBranchId) {
    throw ApiError.forbidden("No tienes acceso a planes correctivos de otra sucursal.");
  }
  return ApiHandler.success(history);
});

export const POST = withTenantAuth(async (req: NextRequest, { auth, params }) => {
  if (!ROLES_GESTION.has(auth.user.role)) {
    throw ApiError.forbidden("No tienes permisos para cerrar o reabrir planes correctivos.");
  }
  const { id } = await params;
  const existing = await getCorrectivePlanHistory({
    companyId: auth.tenantId,
    planId: id,
  });
  const planBranchId = (existing as any)?.plan?.branchId;
  const effectiveBranch = enforceBranchScope(auth.user.role, auth.user.branchId, planBranchId);
  if (effectiveBranch && planBranchId && effectiveBranch !== planBranchId) {
    throw ApiError.forbidden("No tienes permiso para modificar planes correctivos de otra sucursal.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de ciclo de vida del plan correctivo inválidos.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  if (data.action === "CLOSE") {
    const res = await closeCorrectivePlan({
      companyId: auth.tenantId,
      planId: id,
      actorId: auth.user.id,
      verifierId: data.verifierId ?? auth.user.id,
      actionSummary: data.actionSummary,
      evidenceId: data.evidenceId,
    });
    return ApiHandler.success(res);
  }

  const res = await reopenCorrectivePlan({
    companyId: auth.tenantId,
    planId: id,
    actorId: auth.user.id,
    reason: data.reason,
  });
  return ApiHandler.success(res);
});
