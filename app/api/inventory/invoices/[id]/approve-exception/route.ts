import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { isApiError } from "@/lib/api/error";
import { resolveBranchScope } from "@/lib/branch-scope";
import { hasFunctionalActorPermission, hasPermission, roleIsAtLeast, type Role } from "@/lib/permissions";
import { InvoiceMatchingService } from "@/lib/services/invoice-matching-service";
import { z } from "zod";

const approveExceptionSchema = z.object({
  reason: z.string().min(5, "El motivo de la excepción debe tener al menos 5 caracteres"),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: invoiceId } = await params;
    const { user, tenantId } = await requireTenantAuth();

    // Separación de funciones: con perfil funcional, solo FINANZAS (invoices-ap:approve) autoriza excepciones 3-Way Match.
    const canApprove =
      user.role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "invoices-ap",
            "approve",
          )
        : hasPermission(user.role, "inventory", "manage") || roleIsAtLeast(user.role, "GERENTE");

    if (!canApprove) {
      return NextResponse.json(
        { error: "No tienes permisos de auditoría para autorizar excepciones en 3-Way Match" },
        { status: 403 }
      );
    }

    const existing = await InvoiceMatchingService.getInvoiceDetail(invoiceId, tenantId);
    if (!existing) {
      return NextResponse.json({ error: "Factura no encontrada" }, { status: 404 });
    }
    const scope = resolveBranchScope(user.role as Role, user.branchId, existing.invoice.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && existing.invoice.branchId && existing.invoice.branchId !== scope.branchId)) {
      return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
    }

    const body = await req.json();
    const validated = approveExceptionSchema.parse(body);

    const updated = await InvoiceMatchingService.approveMatchException(
      invoiceId,
      tenantId,
      user.id,
      validated.reason
    );

    return NextResponse.json({
      success: true,
      data: updated,
    });
  } catch (error: unknown) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Approve match exception error:", error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Datos inválidos", details: error.issues }, { status: 400 });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error al autorizar la excepción" },
      { status: 500 }
    );
  }
}
