import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import {
  getMentalHealthLeaveBalance,
  submitMentalHealthLeaveRequest,
} from "@/lib/services/mental-health-leave-integration-service";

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

    if (ctx.userRole === "EMPLEADO" && requestedUserId !== ctx.userId) {
      throw ApiError.forbidden("Solo puedes consultar tu propio saldo de salud mental.");
    }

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

    const targetUserId = parsed.userId || ctx.userId;
    if (ctx.userRole === "EMPLEADO" && targetUserId !== ctx.userId) {
      throw ApiError.forbidden("Solo puedes registrar solicitudes para tu propio usuario.");
    }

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
