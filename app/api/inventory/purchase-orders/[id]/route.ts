import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { PurchaseOrderService } from "@/lib/services/purchase-order-service";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";

const transitionSchema = z.object({
  action: z.enum(['submit', 'approve', 'reject', 'send', 'close', 'cancel']),
  rejectionReason: z.string().optional(),
  cancellationReason: z.string().optional(),
});

const updateItemsSchema = z.object({
  items: z.array(z.object({
    id: z.string().optional(),
    itemId: z.string().uuid(),
    orderedQuantity: z.number().positive(),
    unitCost: z.number().min(0),
    notes: z.string().optional(),
  })),
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const { user, tenantId } = await requireTenantAuth();

    const canRead =
      user.role === "ADMIN" && user.functionalProfile !== undefined
        ? hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "purchase-orders",
            "read",
          )
        : hasPermission(user.role, "inventory", "read");

    if (!canRead) {
      return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
    }

    const { id } = await params;
    const po = await PurchaseOrderService.getPO(id);

    if (!po || po.companyId !== tenantId) {
      return NextResponse.json({ error: "Orden de compra no encontrada" }, { status: 404 });
    }

    const scope = resolveBranchScope(user.role as Role, user.branchId, po.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && po.branchId && po.branchId !== scope.branchId)) {
      return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
    }

    return NextResponse.json(po);
  } catch (error: unknown) {
    console.error("Failed to fetch purchase order", error);
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error interno del servidor" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const { user, tenantId } = await requireTenantAuth();

    const { id } = await params;
    const existingPo = await PurchaseOrderService.getPO(id);
    if (!existingPo || existingPo.companyId !== tenantId) {
      return NextResponse.json({ error: "Orden de compra no encontrada" }, { status: 404 });
    }

    const scope = resolveBranchScope(user.role as Role, user.branchId, existingPo.branchId);
    if (scope.kind === "NONE" || (scope.kind === "BRANCH" && existingPo.branchId && existingPo.branchId !== scope.branchId)) {
      return NextResponse.json({ error: "No tienes acceso a esta sucursal" }, { status: 403 });
    }

    const body = await req.json();

    const hasFunctionalProfile = user.role === "ADMIN" && user.functionalProfile !== undefined;

    // Status transitions
    if (body.action) {
      const { action, rejectionReason, cancellationReason } = transitionSchema.parse(body);

      if (hasFunctionalProfile) {
        const requiredAction =
          action === "approve" || action === "reject"
            ? "approve"
            : action === "submit"
              ? "submit"
              : "update";
        if (
          !hasFunctionalActorPermission(
            { role: user.role, functionalProfile: user.functionalProfile },
            "purchase-orders",
            requiredAction,
          )
        ) {
          return NextResponse.json(
            { error: "No tienes permisos para ejecutar esta transición de orden de compra" },
            { status: 403 },
          );
        }
      } else if (!hasPermission(user.role, "inventory", "update")) {
        return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
      }

      switch (action) {
        case 'submit':
          // Flujo matriz OC/OS (Task 6): scoping por tenant + validaciones de
          // presupuesto/emergencias + folio real en transacción.
          return NextResponse.json(
            await PurchaseOrderService.submitForApproval(id, user.id, tenantId),
          );
        case 'approve':
          return NextResponse.json(await PurchaseOrderService.approvePO(id, user.id, tenantId));
        case 'reject':
          if (!rejectionReason) {
            return NextResponse.json({ error: "Se requiere motivo de rechazo" }, { status: 400 });
          }
          return NextResponse.json(
            await PurchaseOrderService.rejectPO(id, user.id, rejectionReason, tenantId),
          );
        case 'send':
          // Emisión (C16.2): la empresa y el rol salen de la sesión, nunca del
          // cuerpo, y el control se aplica antes de cambiar el estado.
          return NextResponse.json(
            await PurchaseOrderService.sendPO(id, user.id, tenantId, user.role),
          );
        case 'close':
          return NextResponse.json(await PurchaseOrderService.closePO(id, user.id, tenantId));
        case 'cancel':
          if (!cancellationReason) {
            return NextResponse.json({ error: "Se requiere motivo de cancelación" }, { status: 400 });
          }
          return NextResponse.json(
            await PurchaseOrderService.cancelPO(id, user.id, cancellationReason, tenantId),
          );
        default:
          return NextResponse.json({ error: "Acción no válida" }, { status: 400 });
      }
    }

    const canUpdate = hasFunctionalProfile
      ? hasFunctionalActorPermission(
          { role: user.role, functionalProfile: user.functionalProfile },
          "purchase-orders",
          "update",
        )
      : hasPermission(user.role, "inventory", "update");

    if (!canUpdate) {
      return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
    }

    // Update PO items
    if (body.items) {
      const { items } = updateItemsSchema.parse(body);
      const updatedItems = await PurchaseOrderService.updatePOItems(id, items, user.id, tenantId);
      return NextResponse.json({ items: updatedItems });
    }

    // Update PO details
    const updateData: Record<string, unknown> = {};
    // purchaseType y costCenterId son obligatorios al enviar (submit); se capturan en borrador.
    const allowedFields = ['dateRequired', 'expectedDeliveryDate', 'notes', 'termsConditions', 'supplierId', 'purchaseType', 'costCenterId'];
    for (const field of allowedFields) {
      if (body[field] !== undefined) {
        updateData[field] = body[field];
      }
    }

    if (Object.keys(updateData).length > 0) {
      const updated = await PurchaseOrderService.updatePO(
        id,
        updateData as Record<string, unknown>,
        user.id,
        tenantId,
      );
      return NextResponse.json(updated);
    }

    return NextResponse.json({ error: "No se especificaron cambios" }, { status: 400 });
  } catch (error: unknown) {
    console.error("Failed to update purchase order", error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Datos inválidos", details: error.issues },
        { status: 400 }
      );
    }

    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Error interno del servidor" },
      { status: 500 }
    );
  }
}
