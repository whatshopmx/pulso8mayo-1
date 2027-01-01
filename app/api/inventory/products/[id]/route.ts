import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, inventoryBatches, inventoryPriceHistory, suppliers } from "@/lib/db/schema";
import { eq, and, sql, ne } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission } from "@/lib/permissions";
import { ApiError, isApiError } from "@/lib/api/error";
import { normalizeSku, duplicateSkuMessage, isUniqueViolation } from "@/lib/inventory/sku";
import {
  parsePurchaseUnitConfig,
  isPurchaseUnitConfigError,
} from "@/lib/inventory/purchase-unit";

const updateProductSchema = z.object({
  name: z.string().min(1).optional(),
  sku: z.string().nullable().optional(),
  barcode: z.string().optional(),
  category: z.string().optional(),
  unit: z.string().optional(),
  batchAllocationPolicy: z.enum(["FEFO", "FIFO"]).optional(),
  purchaseUnit: z.string().nullable().optional(),
  purchaseUnitFactor: z.union([z.number(), z.string()]).nullable().optional(),
  minLevel: z.number().optional(),
  maxLevel: z.number().optional(),
  storageArea: z.string().nullable().optional(),
  allergenInfo: z.string().optional(),
  storageRequirements: z.string().optional(),
  // Tipo de almacenamiento del ítem (loteprod §5.2): dirige la validación de
  // temperatura en recepción. Ausente = sin clasificar (regla legacy > 4°C).
  storageType: z.enum(['DRY', 'REFRIGERATED', 'FROZEN']).optional(),
  typicalShelfLifeDays: z.number().optional(),
  supplierId: z.string().uuid().optional(),
  lastCost: z.number().optional(),
  active: z.boolean().optional(),
  brand: z.string().optional(),
  presentation: z.string().optional(),
  standardCost: z.number().optional(),
  // Fase 4: marca de SKU de alto valor (conteo semanal priorizado).
  isHighValue: z.boolean().optional(),
});

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    if (!hasPermission(user.role, 'inventory', 'read')) {
      return NextResponse.json(
        { error: "No tienes permisos para ver el inventario" },
        { status: 403 }
      );
    }

    if (!tenant.id) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 }
      );
    }

    const product = await withCompanyContext(
      { companyId: tenant.id, actorId: user.id },
      async (tx) => {
        const item = await tx.query.inventoryItems.findFirst({
          where: and(
            eq(inventoryItems.id, id),
            eq(inventoryItems.companyId, tenant.id)
          ),
        });
        if (!item) return null;

        const stockResult = await tx.select({
          totalStock: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity}), 0)`,
        })
          .from(inventoryBatches)
          .where(
            and(
              eq(inventoryBatches.itemId, id),
              eq(inventoryBatches.status, 'AVAILABLE')
            )
          );

        return { ...item, totalStock: stockResult[0]?.totalStock || 0 };
      }
    );

    if (!product) {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 }
      );
    }

    return NextResponse.json(product);
  } catch (error) {
    console.error("Failed to fetch product", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let normalizedSku: string | null = null;
  try {
    const { id } = await params;
    const { user } = await requireAuth();

    if (!hasPermission(user.role, 'inventory', 'update')) {
      return NextResponse.json(
        { error: "No tienes permisos para modificar productos" },
        { status: 403 }
      );
    }

    if (!user.companyId) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const data = updateProductSchema.parse(body);
    const hasSkuField = data.sku !== undefined;
    normalizedSku = hasSkuField ? normalizeSku(data.sku) : null;
    const hasPurchaseUnitField = data.purchaseUnit !== undefined;
    const hasPurchaseFactorField = data.purchaseUnitFactor !== undefined;

    const outcome = await withCompanyContext(
      { companyId: user.companyId, actorId: user.id },
      async (tx) => {
        let purchaseUnitValues: { purchaseUnit: string | null; purchaseUnitFactor: string | null } | null = null;
        if (hasPurchaseUnitField || hasPurchaseFactorField) {
          const currentItem = await tx.query.inventoryItems.findFirst({
            where: and(
              eq(inventoryItems.id, id),
              eq(inventoryItems.companyId, user.companyId!)
            ),
          });
          if (!currentItem) return { kind: "not_found" as const };
          const parsed = parsePurchaseUnitConfig(
            hasPurchaseUnitField ? data.purchaseUnit : currentItem.purchaseUnit,
            hasPurchaseFactorField ? data.purchaseUnitFactor : currentItem.purchaseUnitFactor
          );
          if (isPurchaseUnitConfigError(parsed)) throw ApiError.badRequest(parsed.error);
          purchaseUnitValues = {
            purchaseUnit: parsed.purchaseUnit,
            purchaseUnitFactor: parsed.purchaseUnitFactor,
          };
        }

        if (hasSkuField && normalizedSku) {
          const [existingSku] = await tx
            .select({ id: inventoryItems.id })
            .from(inventoryItems)
            .where(
              and(
                eq(inventoryItems.companyId, user.companyId!),
                ne(inventoryItems.id, id),
                sql`lower(btrim(${inventoryItems.sku})) = lower(${normalizedSku})`
              )
            )
            .limit(1);
          if (existingSku) {
            throw ApiError.conflict(duplicateSkuMessage(normalizedSku));
          }
        }

        if (data.supplierId) {
          const [ownedSupplier] = await tx
            .select({ id: suppliers.id })
            .from(suppliers)
            .where(and(eq(suppliers.id, data.supplierId), eq(suppliers.companyId, user.companyId!)))
            .limit(1);
          if (!ownedSupplier) {
            throw ApiError.badRequest("El proveedor seleccionado no existe para esta empresa.");
          }
        }

        if (data.isHighValue === true) {
          const currentItem = await tx.query.inventoryItems.findFirst({
            where: and(
              eq(inventoryItems.id, id),
              eq(inventoryItems.companyId, user.companyId!)
            ),
          });
          if (currentItem && !currentItem.isHighValue) {
            const rows = await tx
              .select({ n: sql<number>`count(*)` })
              .from(inventoryItems)
              .where(
                and(
                  eq(inventoryItems.companyId, user.companyId!),
                  eq(inventoryItems.isHighValue, true)
                )
              );
            if (Number(rows[0]?.n ?? 0) >= 30) {
              return { kind: "limit" as const };
            }
          }
        }

        if (data.lastCost !== undefined) {
          const currentItem = await tx.query.inventoryItems.findFirst({
            where: and(
              eq(inventoryItems.id, id),
              eq(inventoryItems.companyId, user.companyId!)
            ),
          });

          if (currentItem && currentItem.lastCost !== data.lastCost) {
            await tx.insert(inventoryPriceHistory).values({
              itemId: id,
              previousCost: currentItem.lastCost,
              newCost: data.lastCost,
              supplierId: data.supplierId || currentItem.supplierId,
              changedBy: user.id,
            });
          }
        }

        const {
          purchaseUnit: _ignoredPurchaseUnit,
          purchaseUnitFactor: _ignoredPurchaseUnitFactor,
          ...updateBase
        } = data;
        const updateValues = {
          ...updateBase,
          ...(hasSkuField ? { sku: normalizedSku } : {}),
          ...(purchaseUnitValues ?? {}),
          updatedAt: new Date(),
        };
        const [updated] = await tx.update(inventoryItems)
          .set(updateValues)
          .where(and(
            eq(inventoryItems.id, id),
            eq(inventoryItems.companyId, user.companyId!)
          ))
          .returning();

        return updated ? { kind: "ok" as const, updated } : { kind: "not_found" as const };
      }
    );

    if (outcome.kind === "limit") {
      return NextResponse.json(
        {
          error: `Límite de SKUs de alto valor alcanzado (30). Desmarca otro SKU antes de marcar este como alto valor.`,
        },
        { status: 400 }
      );
    }
    if (outcome.kind === "not_found") {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 }
      );
    }

    return NextResponse.json(outcome.updated);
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
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: duplicateSkuMessage(normalizedSku ?? "indicado") },
        { status: 409 }
      );
    }
    console.error("Failed to update product", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { user } = await requireAuth();

    if (!hasPermission(user.role, 'inventory', 'delete')) {
      return NextResponse.json(
        { error: "No tienes permisos para eliminar productos" },
        { status: 403 }
      );
    }

    if (!user.companyId) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 }
      );
    }

    const [deleted] = await withCompanyContext({ companyId: user.companyId, actorId: user.id }, (tx) =>
      tx.update(inventoryItems)
        .set({ active: false, updatedAt: new Date() })
        .where(and(
          eq(inventoryItems.id, id),
          eq(inventoryItems.companyId, user.companyId!)
        ))
        .returning()
    );

    if (!deleted) {
      return NextResponse.json(
        { error: "Producto no encontrado" },
        { status: 404 }
      );
    }

    return NextResponse.json({ message: "Producto eliminado", id: deleted.id });
  } catch (error) {
    console.error("Failed to delete product", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
