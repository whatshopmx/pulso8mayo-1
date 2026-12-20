import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { z } from "zod";
import { ShiftService } from "@/lib/services/shift-service";

const emergencyDepartureSchema = z.object({
  userId: z.string().min(1, "ID de empleado requerido"),
  branchId: z.string().uuid("ID de sucursal inválido"),
  reason: z.string().min(5, "El motivo debe tener al menos 5 caracteres"),
  targetUserId: z.string().optional(),
  notes: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    const authCtx = await requireTenantAuth();
    if (authCtx.user.role === "READONLY") {
      throw ApiError.forbidden("Los usuarios de solo lectura no pueden registrar salidas de emergencia.");
    }

    const body = await req.json();
    const validatedData = emergencyDepartureSchema.parse(body);

    const effectiveBranchId = enforceBranchScope(
      authCtx.user.role as Role,
      authCtx.user.branchId,
      validatedData.branchId,
    );
    if (!effectiveBranchId || effectiveBranchId !== validatedData.branchId) {
      throw ApiError.forbidden("Solo puedes registrar salidas de emergencia en tu sucursal.");
    }
    await assertBranchOfCompany(authCtx.tenantId, effectiveBranchId);

    if (validatedData.userId !== authCtx.user.id) {
      assertFunctionalPermission(
        authCtx.user,
        "attendance",
        "update",
        "No tienes permisos para registrar salidas de emergencia de otros empleados.",
      );
    }

    const result = await ShiftService.registerEmergencyDeparture({
      userId: validatedData.userId,
      branchId: validatedData.branchId,
      companyId: authCtx.tenantId,
      reason: validatedData.reason,
      requestedBy: authCtx.user.id,
      targetUserId: validatedData.targetUserId,
      notes: validatedData.notes,
    });

    return ApiHandler.success(result);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
