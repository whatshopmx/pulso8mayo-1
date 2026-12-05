import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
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

    const body = await req.json();
    const validatedData = emergencyDepartureSchema.parse(body);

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
