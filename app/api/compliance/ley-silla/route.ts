import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  evaluateAndSaveLeySilla,
  listLeySillaAssessments,
} from "@/lib/services/compliance/ley-silla-persistence-service";

const createAssessmentSchema = z.object({
  branchId: z.string().uuid("branchId debe ser un UUID válido."),
  jobRole: z.string().trim().min(2).max(100),
  standingRiskType: z.enum(["ESTATICA", "DINAMICA", "PROLONGADA"]),
  hoursStandingPerShift: z.number().int().min(0).max(24),
  hasBackrestChair: z.boolean(),
  seatLocation: z.enum(["WORKSTATION", "ADJACENT_ZONE", "REST_ROOM"]),
  ritPausesConfigured: z.boolean(),
  pauseIntervalMinutes: z.number().int().min(15).max(480),
});

export async function GET(req: NextRequest) {
  try {
    const requestedBranchId = new URL(req.url).searchParams.get("branchId") || undefined;
    const { ctx } = await requirePermissionApi("workflows", "read", {
      targetBranchId: requestedBranchId,
      audit: { action: "READ", req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return ApiHandler.success({ assessments: [], summary: { totalEvaluated: 0, compliantCount: 0, nonCompliantCount: 0 } });
    }
    if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
      throw ApiError.forbidden("No tienes acceso para consultar Ley Silla de otra sucursal.");
    }
    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : requestedBranchId ?? null;
    if (effectiveBranchId) {
      await assertBranchOfCompany(ctx.userCompanyId, effectiveBranchId);
    }

    const result = await listLeySillaAssessments(ctx.userCompanyId, effectiveBranchId);
    return ApiHandler.success(result);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = createAssessmentSchema.parse(body);

    const { ctx } = await requirePermissionApi("workflows", "create", {
      targetBranchId: parsed.branchId,
      audit: { action: "UPDATE", resourceId: parsed.branchId, req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, parsed.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== parsed.branchId)) {
      throw ApiError.forbidden("No tienes acceso para evaluar Ley Silla en otra sucursal.");
    }
    await assertBranchOfCompany(ctx.userCompanyId, parsed.branchId);

    const saved = await evaluateAndSaveLeySilla(ctx.userCompanyId, ctx.userId, parsed);
    return ApiHandler.success(saved, 201);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
