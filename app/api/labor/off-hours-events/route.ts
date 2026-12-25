import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  createOffHoursEvent,
  listOffHoursEvents,
  selectOffHoursCompensatoryRest,
} from "@/lib/services/off-hours-event-persistence-service";

const civilDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe tener formato YYYY-MM-DD.");

const createSchema = z.object({
  branchId: z.string().uuid(),
  userId: z.string().min(1),
  eventTitle: z.string().trim().min(2).max(150),
  eventDate: civilDateSchema,
  hoursSpent: z.number().int().min(1).max(16),
  isRestDayEvent: z.boolean(),
  justificationByEmployer: z.string().trim().min(3).max(500),
});

const selectRestSchema = z.object({
  eventId: z.string().uuid(),
  chosenDate: civilDateSchema,
});

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const requestedBranchId = url.searchParams.get("branchId") || undefined;
    const { ctx } = await requirePermissionApi("workflows", "read", {
      targetBranchId: requestedBranchId,
      audit: { action: "READ", req },
    });

    if (ctx.userRole === "EMPLEADO") {
      const items = await listOffHoursEvents(ctx.userCompanyId, { userId: ctx.userId });
      return ApiHandler.success({ legalStatus: "POLICY", items });
    }

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, requestedBranchId);
    if (scope.kind === "NONE") {
      return ApiHandler.success({ legalStatus: "POLICY", items: [] });
    }
    if (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId) {
      throw ApiError.forbidden("No tienes acceso para consultar eventos de otra sucursal.");
    }
    const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : requestedBranchId ?? null;
    if (effectiveBranchId) {
      await assertBranchOfCompany(ctx.userCompanyId, effectiveBranchId);
    }
    const items = await listOffHoursEvents(ctx.userCompanyId, { branchId: effectiveBranchId });
    return ApiHandler.success({ legalStatus: "POLICY", items });
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = createSchema.parse(body);

    const { ctx } = await requirePermissionApi("workflows", "create", {
      targetBranchId: parsed.branchId,
      audit: { action: "UPDATE", resourceId: parsed.branchId, req },
    });

    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, parsed.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== parsed.branchId)) {
      throw ApiError.forbidden("No tienes acceso para convocar eventos en otra sucursal.");
    }
    await assertBranchOfCompany(ctx.userCompanyId, parsed.branchId);

    const created = await createOffHoursEvent(ctx.userCompanyId, ctx.userId, parsed);
    return ApiHandler.success(created, 201);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = selectRestSchema.parse(body);

    const { ctx } = await requirePermissionApi("workflows", "update", {
      audit: { action: "UPDATE", resourceId: parsed.eventId, req },
    });

    const updated = await selectOffHoursCompensatoryRest(ctx.userCompanyId, ctx.userId, parsed);
    return ApiHandler.success(updated);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
