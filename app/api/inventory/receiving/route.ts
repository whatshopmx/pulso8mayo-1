import { NextRequest, NextResponse } from "next/server";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { hasFunctionalActorPermission, hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";
import { processReceiving } from "@/lib/services/receiving-service";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryBatches, inventoryItems, suppliers } from "@/lib/db/schema";
import { eq, and, sql, desc } from "drizzle-orm";
import { z } from "zod";

/**
 * POST /api/inventory/receiving
 * Process a receiving workflow - scan/enter items being received.
 * Body logic lives in lib/services/receiving-service.ts (shared with the
 * workflow extractor, Fase 5).
 */
export async function POST(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();
        const role = user.role as Role;

        const canCreate =
            role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role, functionalProfile: user.functionalProfile },
                      "receiving",
                      "create",
                  )
                : hasPermission(role, "inventory", "create");

        if (!canCreate) {
            return NextResponse.json(
                { error: "No tienes permisos para registrar recepciones" },
                { status: 403 }
            );
        }

        const body = await req.json();
        const branchId = enforceBranchScope(
            role,
            user.branchId,
            (body as { branchId?: string }).branchId ?? null
        );
        if (!branchId) {
            return NextResponse.json(
                { error: "Selecciona una sucursal para registrar la recepción" },
                { status: 400 }
            );
        }
        await assertBranchOfCompany(tenantId, branchId);

        const receiving = await processReceiving(
            {
                user: { id: user.id, companyId: tenantId },
                branchId,
                role,
            },
            body
        );

        return NextResponse.json({
            success: true,
            receiving,
        });
    } catch (error) {
        console.error("Receiving workflow error:", error);

        if (isApiError(error)) {
          // P. ej. 409 por clave de idempotencia ya usada en otra sucursal.
          return NextResponse.json(
            { error: error.message, details: error.details },
            { status: error.statusCode }
          );
        }

        if (error instanceof z.ZodError) {
          return NextResponse.json(
            { error: "Invalid data", details: error.issues },
            { status: 400 }
          );
        }

        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Failed to process receiving" },
            { status: 500 }
        );
    }
}

/**
 * GET /api/inventory/receiving
 * Get pending receiving workflows or recent receiving history
 */
export async function GET(req: NextRequest) {
    try {
        const { user, tenantId } = await requireTenantAuth();
        const role = user.role as Role;

        const canRead =
            role === "ADMIN" && user.functionalProfile !== undefined
                ? hasFunctionalActorPermission(
                      { role, functionalProfile: user.functionalProfile },
                      "receiving",
                      "read",
                  )
                : hasPermission(role, "inventory", "read");

        if (!canRead) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar recepciones" },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const limit = parseInt(searchParams.get("limit") || "50");

        const branchId = enforceBranchScope(role, user.branchId, searchParams.get("branchId"));
        if (!branchId) {
            return NextResponse.json(
                { error: "Selecciona una sucursal para ver recepciones" },
                { status: 400 }
            );
        }
        await assertBranchOfCompany(tenantId, branchId);

        const recentBatches = await withCompanyContext(
            { companyId: tenantId, branchId, actorId: user.id },
            (tx) => tx.select({
                id: inventoryBatches.id,
                lotNumber: inventoryBatches.lotNumber,
                itemId: inventoryBatches.itemId,
                branchId: inventoryBatches.branchId,
                initialQuantity: inventoryBatches.initialQuantity,
                receivedAt: inventoryBatches.receivedAt,
                expirationDate: inventoryBatches.expirationDate,
                supplierId: inventoryBatches.supplierId,
                supplierBatchInfo: inventoryBatches.supplierBatchInfo,
                invoiceNumber: sql<string | null>`${inventoryBatches.supplierBatchInfo} ->> 'invoiceNumber'`,
                originalQuantity: sql<string | null>`${inventoryBatches.supplierBatchInfo} ->> 'originalQuantity'`,
                originalUnit: sql<string | null>`${inventoryBatches.supplierBatchInfo} ->> 'originalUnit'`,
                item: {
                    name: inventoryItems.name,
                    sku: inventoryItems.sku,
                    unit: inventoryItems.unit,
                    purchaseUnit: inventoryItems.purchaseUnit,
                    purchaseUnitFactor: inventoryItems.purchaseUnitFactor,
                    presentation: inventoryItems.presentation,
                },
                supplier: {
                    name: suppliers.name,
                }
            })
            .from(inventoryBatches)
            .leftJoin(inventoryItems, eq(inventoryBatches.itemId, inventoryItems.id))
            .leftJoin(suppliers, eq(inventoryBatches.supplierId, suppliers.id))
            .where(
                and(
                    eq(inventoryBatches.branchId, branchId),
                )
            )
            .orderBy(desc(inventoryBatches.receivedAt))
            .limit(limit)
        );

        return NextResponse.json({
            success: true,
            receivings: recentBatches,
        });

    } catch (error) {
        console.error("Get receiving error:", error);
        if (isApiError(error)) {
            return NextResponse.json(
                { error: error.message, details: error.details },
                { status: error.statusCode }
            );
        }
        return NextResponse.json(
            { error: "Failed to fetch receiving data" },
            { status: 500 }
        );
    }
}