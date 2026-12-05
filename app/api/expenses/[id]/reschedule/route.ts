import { z } from "zod";
import { withRoleAuth } from "@/lib/api/with-auth";
import { hasFunctionalActorPermission } from "@/lib/permissions";
import { ApiError, isApiError } from "@/lib/api/error";
import { ApiHandler } from "@/lib/api/response";
import { resolveBranchScope } from "@/lib/branch-scope";
import { rescheduleOperatingExpense } from "@/lib/services/expense-service";
import { localDateString } from "@/lib/workflows/today";

/**
 * POST /api/expenses/[id]/reschedule
 *
 * Mueve la fecha de vencimiento de un gasto.
 *
 * Reprogramar es una decisión real de tesorería —se negoció con el proveedor, o
 * simplemente no alcanza— y la proyección la refleja de inmediato. Lo que no se
 * puede es mover al pasado: eso no reprograma nada, sólo maquilla un vencido
 * para que deje de aparecer como tal.
 */
const bodySchema = z.object({
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe venir como YYYY-MM-DD."),
});

export const POST = withRoleAuth(
  ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE"],
  async (req, { auth, params }) => {
    if (
      auth.user.role === "ADMIN" &&
      auth.user.functionalProfile !== undefined &&
      !hasFunctionalActorPermission(
        { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
        "expenses",
        "update",
      )
    ) {
      throw ApiError.forbidden("No tienes permisos para reprogramar gastos.");
    }

    const { id } = await (params as unknown as Promise<{ id: string }>);
    if (!id) throw ApiError.badRequest("Falta el identificador del gasto.");

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      throw ApiError.badRequest(
        parsed.error.issues[0]?.message ?? "La fecha es inválida."
      );
    }

    // Mismo criterio que pagar: el alcance sale de la sesión. Correr un
    // vencimiento saca un gasto de la lista de vencidos de otra sucursal.
    const scope = resolveBranchScope(auth.user.role, auth.user.branchId);

    try {
      const updated = await rescheduleOperatingExpense(
        id,
        auth.tenantId,
        scope,
        auth.user.name || auth.user.email || "un usuario",
        parsed.data.dueDate,
        localDateString(new Date(), null)
      );
      return ApiHandler.success(updated);
    } catch (error) {
      if (isApiError(error)) throw error;
      throw ApiError.badRequest(
        error instanceof Error ? error.message : "No se pudo reprogramar el gasto."
      );
    }
  }
);
