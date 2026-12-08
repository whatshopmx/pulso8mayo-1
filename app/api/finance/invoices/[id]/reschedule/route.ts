import { z } from "zod";
import { withRoleAuth } from "@/lib/api/with-auth";
import { hasFunctionalActorPermission } from "@/lib/permissions";
import { ApiError, isApiError } from "@/lib/api/error";
import { ApiHandler } from "@/lib/api/response";
import { resolveBranchScope } from "@/lib/branch-scope";
import { rescheduleInvoiceDueDate } from "@/lib/services/invoice-due-date";

/**
 * POST /api/finance/invoices/[id]/reschedule
 *
 * Captura o reprograma la fecha de vencimiento (`dueDate`) de una factura
 * pendiente de pago (tanto de compras de inventario como de órdenes de servicio).
 */
const bodySchema = z.object({
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha debe venir como YYYY-MM-DD."),
  reason: z.string().trim().max(300).optional().nullable(),
});

export const POST = withRoleAuth(
  ["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE"],
  async (req, { auth, params }) => {
    if (
      auth.user.role === "ADMIN" &&
      auth.user.functionalProfile !== undefined &&
      !hasFunctionalActorPermission(
        { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
        "invoices-ap",
        "update",
      ) &&
      !hasFunctionalActorPermission(
        { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
        "treasury",
        "update",
      )
    ) {
      throw ApiError.forbidden("No tienes permisos para actualizar el vencimiento de facturas.");
    }

    const { id } = await (params as unknown as Promise<{ id: string }>);
    if (!id) throw ApiError.badRequest("Falta el identificador de la factura.");

    const parsed = bodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      throw ApiError.badRequest(
        parsed.error.issues[0]?.message ?? "Los datos de reprogramación no son válidos.",
      );
    }

    const scope = resolveBranchScope(auth.user.role, auth.user.branchId);

    try {
      const updated = await rescheduleInvoiceDueDate({
        invoiceId: id,
        companyId: auth.tenantId,
        scope,
        actorId: auth.user.id,
        actorName: auth.user.name || auth.user.email || "un usuario",
        newDueDate: parsed.data.dueDate,
        reason: parsed.data.reason ?? null,
      });

      return ApiHandler.success({
        id: updated.id,
        dueDate: updated.dueDate,
        paymentNotes: updated.paymentNotes,
      });
    } catch (error) {
      if (isApiError(error)) throw error;
      throw ApiError.badRequest(
        error instanceof Error ? error.message : "No se pudo actualizar el vencimiento de la factura.",
      );
    }
  },
);
