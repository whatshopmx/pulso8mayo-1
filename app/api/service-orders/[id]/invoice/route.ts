import { NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission } from "@/lib/permissions";
import { ApiError, isApiError } from "@/lib/api/error";
import { readOperatingCfdiUpload } from "@/lib/services/operating-cfdi-upload";
import { uploadServiceOrderCfdi } from "@/lib/services/service-order-cfdi-service";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * POST /api/service-orders/[id]/invoice
 *
 * Captura directa de CFDI XML para una Orden de Servicio (`destination = 'SERVICE_ORDER'`).
 * Evita que las facturas de OS tengan que subirse por el endpoint de compras de inventario.
 */
export async function POST(req: Request, { params }: RouteParams) {
  try {
    const auth = await requireTenantAuth();
    if (!hasPermission(auth.user.role, "inventory", "update")) {
      throw ApiError.forbidden("No tienes permisos para cargar facturas en órdenes de servicio.");
    }

    const { id } = await params;
    const { form, xml } = await readOperatingCfdiUpload(req);
    const payeeIdRaw = form.get("payeeId");
    const payeeId = typeof payeeIdRaw === "string" && payeeIdRaw.trim() ? payeeIdRaw.trim() : null;
    const dueDateRaw = form.get("dueDate");
    const dueDate = typeof dueDateRaw === "string" && dueDateRaw.trim() ? dueDateRaw.trim() : null;

    const result = await uploadServiceOrderCfdi(
      {
        userId: auth.user.id,
        companyId: auth.tenantId,
        role: auth.user.role,
        assignedBranchId: auth.branchId,
      },
      { serviceOrderId: id, xml, payeeId, dueDate },
    );

    return NextResponse.json(
      { success: true, data: result },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (!isApiError(error)) {
      console.error("service-order-invoice-upload: fallo inesperado", {
        name: error instanceof Error ? error.name : "unknown",
      });
    }
    return NextResponse.json(
      {
        success: false,
        error: isApiError(error)
          ? error.message
          : "No se pudo cargar el CFDI para la orden de servicio.",
      },
      { status: isApiError(error) ? error.statusCode : 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
