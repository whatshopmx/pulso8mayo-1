import { NextRequest } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { resolveBranchScope } from "@/lib/branch-scope";
import { ApiError } from "@/lib/api/error";
import { ApiHandler } from "@/lib/api/response";
import type { Role } from "@/lib/permissions";
import {
  authorizeSeveranceSimulation,
  linkAuthorizedSeveranceToTermination,
  listSeveranceSimulations,
  simulateAndSaveSeverance,
} from "@/lib/services/severance-simulation-service";

async function assertEmployeeInBranchScope(
  ctx: { userCompanyId: string; userRole: Role; userBranchId?: string | null },
  targetUserId: string
) {
  const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId);
  if (scope.kind === "ALL") return;
  if (scope.kind === "NONE") {
    throw ApiError.forbidden("No tienes una sucursal asignada.");
  }

  const [emp] = await db
    .select({ id: users.id, branchId: users.branchId })
    .from(users)
    .where(and(eq(users.id, targetUserId), eq(users.companyId, ctx.userCompanyId)))
    .limit(1);

  if (!emp) {
    throw ApiError.notFound("Colaborador no encontrado en esta empresa.");
  }
  if (emp.branchId !== scope.branchId) {
    throw ApiError.forbidden("No tienes acceso a finiquitos de colaboradores de otra sucursal.");
  }
}

const simulateSchema = z.object({
  userId: z.string().min(1),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "effectiveDate debe ser YYYY-MM-DD."),
  wageZone: z.enum(["GENERAL", "ZLFN"]),
  dailyIntegratedSalaryMXN: z.number().positive(),
  registeredSalaryMXN: z.number().positive().nullable().optional(),
  tenureYears: z.number().min(0).max(80),
  isAiReplacement: z.boolean().default(false),
  aiPremiumPolicyEnabled: z.boolean().default(false),
});

const patchSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("AUTHORIZE"),
    simulationId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("LINK_TERMINATION"),
    simulationId: z.string().uuid(),
    userId: z.string().min(1),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const { ctx } = await requirePermissionApi("payroll", "read", {
      classification: "SENSITIVE",
      audit: { action: "READ", req },
    });
    const userId = new URL(req.url).searchParams.get("userId") || undefined;
    if (userId) {
      await assertEmployeeInBranchScope(ctx, userId);
    }
    const simulations = await listSeveranceSimulations(ctx.userCompanyId, userId);
    return ApiHandler.success({ simulations });
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = simulateSchema.parse(body);

    const { ctx } = await requirePermissionApi("payroll", "create", {
      classification: "SENSITIVE",
      audit: { action: "UPDATE", resourceId: parsed.userId, req },
    });

    await assertEmployeeInBranchScope(ctx, parsed.userId);

    const saved = await simulateAndSaveSeverance(ctx.userCompanyId, ctx.userId, parsed);
    return ApiHandler.success(saved, 201);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = patchSchema.parse(body);

    const { ctx } = await requirePermissionApi("payroll", "update", {
      classification: "SENSITIVE",
      audit: { action: "UPDATE", resourceId: parsed.simulationId, req },
    });

    if (parsed.action === "AUTHORIZE") {
      const authorized = await authorizeSeveranceSimulation(
        ctx.userCompanyId,
        ctx.userId,
        parsed.simulationId,
      );
      return ApiHandler.success(authorized);
    }

    await assertEmployeeInBranchScope(ctx, parsed.userId);

    const linked = await linkAuthorizedSeveranceToTermination(
      ctx.userCompanyId,
      ctx.userId,
      parsed.userId,
      parsed.simulationId,
    );
    return ApiHandler.success(linked);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
