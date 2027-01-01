import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, inventoryBatches, inventoryPriceHistory, suppliers } from "@/lib/db/schema";
import { eq, desc, and, sql, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { ApiError, isApiError } from "@/lib/api/error";
import { normalizeSku, duplicateSkuMessage, isUniqueViolation } from "@/lib/inventory/sku";
import {
  parsePurchaseUnitConfig,
  isPurchaseUnitConfigError,
} from "@/lib/inventory/purchase-unit";

const createProductSchema = z.object({
  name: z.string().min(1),
  sku: z.string().nullable().optional(),
  barcode: z.string().optional(),
  category: z.string().optional(),
  minLevel: z.number().optional(),
  maxLevel: z.number().optional(),
  unit: z.string().default('UNIT'),
  batchAllocationPolicy: z.enum(["FEFO", "FIFO"]).optional(),
  purchaseUnit: z.string().nullable().optional(),
  purchaseUnitFactor: z.union([z.number(), z.string()]).nullable().optional(),
  supplierId: z.string().uuid().optional(),
  lastCost: z.number().optional(),
  allergenInfo: z.string().optional(),
  storageArea: z.string().optional(),
  storageRequirements: z.string().optional(),
  // Tipo de almacenamiento del ítem (loteprod §5.2): dirige la validación de
  // temperatura en recepción. Ausente = sin clasificar (regla legacy > 4°C).
  storageType: z.enum(['DRY', 'REFRIGERATED', 'FROZEN']).optional(),
  typicalShelfLifeDays: z.number().optional(),
  brand: z.string().optional(),
  presentation: z.string().optional(),
  standardCost: z.number().optional(),
  // Fase 4: marca de SKU de alto valor (conteo semanal priorizado).
  isHighValue: z.boolean().optional(),
});

/** Fase 4: límite de SKUs de alto valor por empresa (regla 80/20 en el onboarding). */
const MAX_HIGH_VALUE_SKUS = 30;

export async function GET(req: NextRequest) {
  try {
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    // Permission check
    if (!hasPermission(user.role, 'inventory', 'read')) {
      return NextResponse.json(
        { error: "No tienes permisos para ver el inventario" },
        { status: 403 }
      );
    }

    // Strict Tenant Check: Filter by user's company
    if (!tenant.id) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const branchId = enforceBranchScope(
      user.role as Role,
      user.branchId ?? tenant.branchId,
      searchParams.get("branchId"),
    );
    if (branchId) {
      await assertBranchOfCompany(tenant.id, branchId);
    }
    const category = searchParams.get("category");

    const whereConditions = [eq(inventoryItems.companyId, tenant.id)];
    if (category) {
      whereConditions.push(eq(inventoryItems.category, category));
    }

    const itemsWithStock = await withCompanyContext(
      { companyId: tenant.id, branchId: branchId ?? null, actorId: user.id },
      async (tx) => {
        const items = await tx
          .select()
          .from(inventoryItems)
          .where(and(...whereConditions))
          .orderBy(desc(inventoryItems.createdAt));

        if (!branchId || items.length === 0) return items;

        const itemIds = items.map(item => item.id);
        const stockLevels = await tx.select({
          itemId: inventoryBatches.itemId,
          totalStock: sql<number>`sum(${inventoryBatches.currentQuantity})`,
        })
        .from(inventoryBatches)
        .where(
          and(
            eq(inventoryBatches.branchId, branchId),
            inArray(inventoryBatches.itemId, itemIds),
            eq(inventoryBatches.status, 'AVAILABLE')
          )
        )
        .groupBy(inventoryBatches.itemId);

        const stockMap = new Map(stockLevels.map(s => [s.itemId, s.totalStock]));

        return items.map(item => ({
          ...item,
          currentStock: stockMap.get(item.id) || 0,
          isLowStock: (stockMap.get(item.id) || 0) < (item.minLevel || 0),
        }));
      }
    );

    return NextResponse.json(itemsWithStock);
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Failed to fetch products", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  let normalizedSku: string | null = null;
  try {
    const { user } = await requireAuth();

    // Permission check
    if (!hasPermission(user.role, 'inventory', 'create')) {
      return NextResponse.json(
        { error: "No tienes permisos para crear productos" },
        { status: 403 }
      );
    }

    // Strict Tenant Check: Must have company assigned
    if (!user.companyId) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 }
      );
    }

    const body = await req.json();
    const data = createProductSchema.parse(body);
    const sku = normalizeSku(data.sku);
    normalizedSku = sku;
    const purchaseUnitConfig = parsePurchaseUnitConfig(data.purchaseUnit, data.purchaseUnitFactor);
    if (isPurchaseUnitConfigError(purchaseUnitConfig)) {
      throw ApiError.badRequest(purchaseUnitConfig.error);
    }

    const result = await withCompanyContext(
      { companyId: user.companyId, actorId: user.id },
      async (tx) => {
        if (sku) {
          const [existingSku] = await tx
            .select({ id: inventoryItems.id })
            .from(inventoryItems)
            .where(
              and(
                eq(inventoryItems.companyId, user.companyId!),
                sql`lower(btrim(${inventoryItems.sku})) = lower(${sku})`
              )
            )
            .limit(1);
          if (existingSku) {
            throw ApiError.conflict(duplicateSkuMessage(sku));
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

        if (data.isHighValue) {
          const rows = await tx
            .select({ n: sql<number>`count(*)` })
            .from(inventoryItems)
            .where(
              and(eq(inventoryItems.companyId, user.companyId!), eq(inventoryItems.isHighValue, true))
            );
          const current = Number(rows[0]?.n ?? 0);
          if (current >= MAX_HIGH_VALUE_SKUS) {
            return { limitExceeded: true as const, current };
          }
        }

        const newItem = await tx.insert(inventoryItems).values({
          companyId: user.companyId!,
          ...data,
          sku,
          batchAllocationPolicy: data.batchAllocationPolicy,
          purchaseUnit: purchaseUnitConfig.purchaseUnit,
          purchaseUnitFactor: purchaseUnitConfig.purchaseUnitFactor,
        }).returning();

        if (data.lastCost) {
          await tx.insert(inventoryPriceHistory).values({
            itemId: newItem[0].id,
            newCost: data.lastCost,
            changedBy: user.id,
          });
        }

        return { limitExceeded: false as const, item: newItem[0] };
      }
    );

    if (result.limitExceeded) {
      return NextResponse.json(
        {
          error: `Límite de SKUs de alto valor alcanzado: ya hay ${result.current} de ${MAX_HIGH_VALUE_SKUS}. Marca máximo ${MAX_HIGH_VALUE_SKUS} SKUs (los que concentran el 80% del costo) para no abandonar el conteo semanal.`,
        },
        { status: 400 }
      );
    }

    return NextResponse.json(result.item);
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Datos inválidos", details: error.issues }, { status: 400 });
    }
    if (isUniqueViolation(error)) {
      return NextResponse.json(
        { error: duplicateSkuMessage(normalizedSku ?? "indicado") },
        { status: 409 }
      );
    }
    console.error("Failed to create product", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 }
    );
  }
}
