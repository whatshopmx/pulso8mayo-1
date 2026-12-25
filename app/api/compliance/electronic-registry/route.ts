import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  ELECTRONIC_REGISTRY_STATUSES,
  listElectronicRegistryReadiness,
  upsertElectronicRegistryReadiness,
} from "@/lib/services/compliance/electronic-registry-readiness-service";

const upsertSchema = z.object({
  branchId: z.string().uuid("branchId debe ser un UUID válido."),
  status: z.enum(ELECTRONIC_REGISTRY_STATUSES),
  registrySystemName: z.string().max(120).nullable().optional(),
  signedAgreementUrl: z
    .string()
    .url("signedAgreementUrl debe ser una URL válida.")
    .max(500)
    .nullable()
    .optional()
    .or(z.literal("")),
  notes: z.string().max(1000).nullable().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const requestedBranchId = new URL(req.url).searchParams.get("branchId") || undefined;
    const { ctx } = await requirePermissionApi("settings", "read", {
      targetBranchId: requestedBranchId,
      audit: { action: "READ", req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return ApiHandler.success({ items: [], legalMeta: null });
    }
    if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
      throw ApiError.forbidden("No tienes acceso para consultar la preparación de otra sucursal.");
    }
    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : requestedBranchId ?? null;
    if (effectiveBranchId) {
      await assertBranchOfCompany(ctx.userCompanyId, effectiveBranchId);
    }

    const result = await listElectronicRegistryReadiness(ctx.userCompanyId, effectiveBranchId);
    return ApiHandler.success(result);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = upsertSchema.parse(body);

    const { ctx } = await requirePermissionApi("settings", "update", {
      targetBranchId: parsed.branchId,
      audit: { action: "UPDATE", resourceId: parsed.branchId, req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, parsed.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== parsed.branchId)) {
      throw ApiError.forbidden("No tienes acceso para editar la preparación de otra sucursal.");
    }
    await assertBranchOfCompany(ctx.userCompanyId, parsed.branchId);

    const updated = await upsertElectronicRegistryReadiness(ctx.userCompanyId, ctx.userId, {
      branchId: parsed.branchId,
      status: parsed.status,
      registrySystemName: parsed.registrySystemName ?? null,
      signedAgreementUrl: parsed.signedAgreementUrl || null,
      notes: parsed.notes ?? null,
    });

    return ApiHandler.success(updated);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
