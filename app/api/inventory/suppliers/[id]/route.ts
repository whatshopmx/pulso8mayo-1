import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { ApiError, isApiError } from "@/lib/api/error";
import { enforceBranchScope } from "@/lib/branch-scope";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { AuditService } from "@/lib/services/audit-service";
import { updateSupplierPaymentTerms } from "@/lib/services/accounts-payable-service";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { suppliers, payees } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { z } from "zod";

const supplierSchema = z.object({
    name: z.string().min(1, "Name is required").optional(),
    contactName: z.string().optional(),
    email: z.string().email().optional().or(z.literal("")),
    phone: z.string().optional(),
    address: z.string().optional(),
    taxId: z.string().optional(),
    active: z.boolean().default(true).optional(),
    matchTolerancePercent: z.number().int().min(0).max(100).default(5).optional(),
    /**
     * Días de crédito acordados con el proveedor. 0 = pago de contado.
     * De aquí sale el vencimiento de cada factura recibida (accounts-payable).
     */
    paymentTermsDays: z.number().int().min(0).max(180).optional(),
    /** Contraparte (payee) vinculada para CxP. */
    payeeId: z.string().uuid().nullable().optional(),
    /** Forma de pago acordada (catálogo c_FormaPago del SAT). Null = sin especificar. */
    paymentMethod: z
        .enum(["TRANSFER", "CASH", "CHECK", "CREDIT_CARD", "DEBIT_CARD", "OTHER"])
        .nullable()
        .optional(),
});

/**
 * GET /api/inventory/suppliers/[id]
 * Get details of a specific supplier
 */
export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canRead =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "suppliers",
                      "read",
                  )
                : hasPermission(user.role, "inventory", "read");

        if (!canRead) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar proveedores" },
                { status: 403 }
            );
        }

        const { id } = await params;
        const supplier = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
            tx.query.suppliers.findFirst({
                where: and(
                    eq(suppliers.id, id),
                    eq(suppliers.companyId, tenantId)
                ),
            })
        );

        if (!supplier) {
            return NextResponse.json(
                { error: "Supplier not found" },
                { status: 404 }
            );
        }

        return NextResponse.json({
            success: true,
            supplier,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Get supplier error:", error);
        return NextResponse.json(
            { error: "Failed to fetch supplier" },
            { status: 500 }
        );
    }
}

/**
 * PATCH /api/inventory/suppliers/[id]
 * Update a supplier
 */
export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canUpdate =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "suppliers",
                      "update",
                  )
                : hasPermission(user.role, "inventory", "update");

        if (!canUpdate) {
            return NextResponse.json(
                { error: "No tienes permisos para modificar proveedores" },
                { status: 403 }
            );
        }

        const { id } = await params;
        const body = await req.json();
        const validatedData = supplierSchema.parse(body);

        const patchResult = await withCompanyContext({ companyId: tenantId, actorId: user.id }, async (tx) => {
            const existingSupplier = await tx.query.suppliers.findFirst({
                where: and(
                    eq(suppliers.id, id),
                    eq(suppliers.companyId, tenantId)
                ),
            });

            if (!existingSupplier) return null;

            if (validatedData.payeeId) {
                const [validPayee] = await tx
                    .select({ id: payees.id })
                    .from(payees)
                    .where(and(eq(payees.id, validatedData.payeeId), eq(payees.companyId, tenantId)))
                    .limit(1);
                if (!validPayee) {
                    throw ApiError.badRequest("La contraparte seleccionada no existe para esta empresa.");
                }
            }

            const [updatedSupplier] = await tx.update(suppliers)
                .set({
                    ...validatedData,
                    updatedAt: new Date(),
                })
                .where(and(eq(suppliers.id, id), eq(suppliers.companyId, tenantId)))
                .returning();

            return { existingSupplier, updatedSupplier };
        });

        if (!patchResult) {
            return NextResponse.json(
                { error: "Supplier not found" },
                { status: 404 }
            );
        }
        const { existingSupplier, updatedSupplier } = patchResult;

        // Cambiar los días de crédito no es solo editar un campo: los
        // vencimientos ya calculados con los términos viejos quedarían
        // mintiendo. El servicio de cuentas por pagar recalcula el dueDate de
        // las facturas que siguen SIN pagarse (las liquidadas no se tocan, eso
        // sería reescribir historial).
        if (
            validatedData.paymentTermsDays !== undefined &&
            validatedData.paymentTermsDays !== existingSupplier.paymentTermsDays
        ) {
            await updateSupplierPaymentTerms(
                tenantId,
                id,
                validatedData.paymentTermsDays
            );
        }

        AuditService.logInventoryAction({
            companyId: tenantId,
            branchId: enforceBranchScope(
                user.role as Role,
                user.branchId,
                null
            ) ?? '',
            action: 'UPDATE',
            entityType: 'SUPPLIER',
            entityId: id,
            oldValue: existingSupplier,
            newValue: updatedSupplier,
            performedBy: user.id,
            reason: 'Supplier updated',
        });

        return NextResponse.json({
            success: true,
            supplier: updatedSupplier,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Update supplier error:", error);
        
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid data", details: error.issues },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: "Failed to update supplier" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/inventory/suppliers/[id]
 * Soft delete a supplier (set active = false)
 */
export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { user, tenantId } = await requireTenantAuth();

        const canDelete =
            user.role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role: user.role, functionalProfile: user.functionalProfile },
                      "suppliers",
                      "delete",
                  )
                : hasPermission(user.role, "inventory", "delete");

        if (!canDelete) {
            return NextResponse.json(
                { error: "No tienes permisos para eliminar proveedores" },
                { status: 403 }
            );
        }

        const { id } = await params;

        const existingSupplier = await withCompanyContext({ companyId: tenantId, actorId: user.id }, async (tx) => {
            const existing = await tx.query.suppliers.findFirst({
                where: and(
                    eq(suppliers.id, id),
                    eq(suppliers.companyId, tenantId)
                ),
            });

            if (!existing) return null;

            await tx.update(suppliers)
                .set({
                    active: false,
                    updatedAt: new Date(),
                })
                .where(and(eq(suppliers.id, id), eq(suppliers.companyId, tenantId)));

            return existing;
        });

        if (!existingSupplier) {
            return NextResponse.json(
                { error: "Supplier not found" },
                { status: 404 }
            );
        }

        AuditService.logInventoryAction({
            companyId: tenantId,
            branchId: enforceBranchScope(
                user.role as Role,
                user.branchId,
                null
            ) ?? '',
            action: 'DELETE',
            entityType: 'SUPPLIER',
            entityId: id,
            oldValue: existingSupplier,
            performedBy: user.id,
            reason: 'Supplier soft-deleted',
        });

        return NextResponse.json({
            success: true,
            message: "Supplier deleted successfully",
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Delete supplier error:", error);
        return NextResponse.json(
            { error: "Failed to delete supplier" },
            { status: 500 }
        );
    }
}
