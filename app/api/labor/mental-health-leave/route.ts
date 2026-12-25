import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { resolveBranchScope } from "@/lib/branch-scope";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";
import {
  getMentalHealthLeaveBalance,
  submitMentalHealthLeaveRequest,
} from "@/lib/services/mental-health-leave-integration-service";

async function assertTargetEmployeeInScope(
  ctx: { userId: string; userCompanyId: string; userRole: Role; userBranchId?: string | null },
  targetUserId: string
) {
  if (targetUserId === ctx.userId) return;

  if (ctx.userRole === "EMPLEADO" || ctx.userRole === "READONLY") {
    throw ApiError.forbidden("Solo puedes acceder a tu propia información de salud mental.");
  }

  const [targetUser] = await db
    .select({ id: users.id, branchId: users.branchId })
    .from(users)
    .where(and(eq(users.id, targetUserId), eq(users.companyId, ctx.userCompanyId)))
    .limit(1);

  if (!targetUser) {
    throw ApiError.notFound("Empleado no encontrado.");
  }

  const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, targetUser.branchId);
  if (scope.kind === "NONE" || (scope.kind === "BRANCH" && targetUser.branchId !== scope.branchId)) {
    throw ApiError.forbidden("No tienes acceso a empleados de otra sucursal.");
  }
}

const createSchema = z.object({
  userId: z.string().min(1).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "startDate debe ser YYYY-MM-DD."),
  daysRequested: z.number().int().min(1).max(7),
  hasMedicalCertificate: z.boolean().default(false),
});

export async function GET(req: NextRequest) {
  try {
    const { ctx } = await requirePermissionApi("profile", "read", {
      audit: { action: "READ", req },
    });
    const url = new URL(req.url);
    const requestedUserId = url.searchParams.get("userId") || ctx.userId;
    const year = Number(url.searchParams.get("year") || new Date().getFullYear());

    await assertTargetEmployeeInScope(ctx, requestedUserId);

    const balance = await getMentalHealthLeaveBalance(ctx.userCompanyId, requestedUserId, year);
    return ApiHandler.success(balance);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = createSchema.parse(body);

    const { ctx } = await requirePermissionApi("profile", "create", {
      audit: { action: "UPDATE", req },
    });

    if (ctx.userRole === "READONLY") {
      throw ApiError.forbidden("Tu rol de solo lectura no puede registrar solicitudes de salud mental.");
    }

    const targetUserId = parsed.userId || ctx.userId;
    await assertTargetEmployeeInScope(ctx, targetUserId);

    const created = await submitMentalHealthLeaveRequest(ctx.userCompanyId, ctx.userId, {
      userId: targetUserId,
      startDate: parsed.startDate,
      daysRequested: parsed.daysRequested,
      hasMedicalCertificate: parsed.hasMedicalCertificate,
    });
    return ApiHandler.success(created, 201);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
