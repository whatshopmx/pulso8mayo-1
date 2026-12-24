import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { ApiError, isApiError } from "@/lib/api/error";
import { hasFunctionalActorPermission, hasPermission } from "@/lib/permissions";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { supplierItems, inventoryItems, suppliers } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { z } from "zod";

const linkItemSchema = z.object({
    itemId: z.string().uuid("Invalid item ID"),
    supplierSku: z.string().optional(),
    price: z.number().min(0).optional(), // in pesos/decimals
    presentation: z.string().optional(),
    leadTimeDays: z.number().min(0).default(3),
});

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id: supplierId } = await params;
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
                { error: "No tienes permisos para ver el inventario" },
                { status: 403 }
            );
        }

        const items = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
            tx.select({
                id: supplierItems.id,
                itemId: supplierItems.itemId,
                name: inventoryItems.name,
                category: inventoryItems.category,
                unit: inventoryItems.unit,
                supplierSku: supplierItems.supplierSku,
                price: supplierItems.price,
                presentation: supplierItems.presentation,
                leadTimeDays: supplierItems.leadTimeDays,
                baseLastCost: inventoryItems.lastCost,
            })
            .from(supplierItems)
            .innerJoin(inventoryItems, eq(supplierItems.itemId, inventoryItems.id))
            .where(
                and(
                    eq(supplierItems.supplierId, supplierId),
                    eq(supplierItems.companyId, tenantId)
                )
            )
        );

        return NextResponse.json({
            success: true,
            items: items.map(item => ({
                ...item,
                price: item.price ? item.price / 100 : null,
                baseLastCost: item.baseLastCost ? item.baseLastCost / 100 : null,
            })),
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Get supplier items error:", error);
        return NextResponse.json(
            { error: "Failed to fetch supplier items" },
            { status: 500 }
        );
    }
}

export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id: supplierId } = await params;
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

        const body = await req.json();
        const data = linkItemSchema.parse(body);

        const priceInCents = data.price ? Math.round(data.price * 100) : null;

        const [newItem] = await withCompanyContext({ companyId: tenantId, actorId: user.id }, async (tx) => {
            const [ownedSupplier] = await tx
                .select({ id: suppliers.id })
                .from(suppliers)
                .where(and(eq(suppliers.id, supplierId), eq(suppliers.companyId, tenantId)))
                .limit(1);
            if (!ownedSupplier) {
                throw ApiError.notFound("Proveedor no encontrado");
            }

            const [ownedItem] = await tx
                .select({ id: inventoryItems.id })
                .from(inventoryItems)
                .where(and(eq(inventoryItems.id, data.itemId), eq(inventoryItems.companyId, tenantId)))
                .limit(1);
            if (!ownedItem) {
                throw ApiError.notFound("Insumo no encontrado");
            }

            return tx.insert(supplierItems).values({
                companyId: tenantId,
                supplierId,
                itemId: data.itemId,
                supplierSku: data.supplierSku || null,
                price: priceInCents,
                presentation: data.presentation || null,
                leadTimeDays: data.leadTimeDays,
            })
            .onConflictDoUpdate({
                target: [supplierItems.supplierId, supplierItems.itemId],
                set: {
                    supplierSku: data.supplierSku || null,
                    price: priceInCents,
                    presentation: data.presentation || null,
                    leadTimeDays: data.leadTimeDays,
                    updatedAt: new Date(),
                }
            })
            .returning();
        });

        return NextResponse.json({
            success: true,
            item: newItem,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        if (error instanceof z.ZodError) {
            return NextResponse.json(
                { error: "Datos inválidos", details: error.issues },
                { status: 400 }
            );
        }
        console.error("Link supplier item error:", error);
        return NextResponse.json(
            { error: "Failed to link item to supplier" },
            { status: 500 }
        );
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id: supplierId } = await params;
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

        const { searchParams } = new URL(req.url);
        const itemId = searchParams.get("itemId");

        if (!itemId) {
            return NextResponse.json(
                { error: "itemId required" },
                { status: 400 }
            );
        }

        const [deleted] = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
            tx.delete(supplierItems)
                .where(
                    and(
                        eq(supplierItems.supplierId, supplierId),
                        eq(supplierItems.itemId, itemId),
                        eq(supplierItems.companyId, tenantId)
                    )
                )
                .returning()
        );

        if (!deleted) {
            return NextResponse.json(
                { error: "Item connection not found" },
                { status: 404 }
            );
        }

        return NextResponse.json({
            success: true,
            message: "Item unlinked from supplier",
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Unlink supplier item error:", error);
        return NextResponse.json(
            { error: "Failed to unlink item" },
            { status: 500 }
        );
    }
}
