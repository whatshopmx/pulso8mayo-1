import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, inventoryBatches, inventoryMovements, branches } from "@/lib/db/schema";
import { eq, and, sql, desc, gte, lte, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";

export async function GET(req: NextRequest) {
  try {
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    if (!hasPermission(user.role, 'inventory', 'read')) {
      return NextResponse.json({ error: "No tienes permisos" }, { status: 403 });
    }

    if (!tenant.id) {
      return NextResponse.json({ error: "Usuario no asignado a una empresa" }, { status: 403 });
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
    const typeParam = searchParams.get("type");
    const dateFrom = searchParams.get("dateFrom");
    const dateTo = searchParams.get("dateTo");
    const itemId = searchParams.get("itemId");
    const performedBy = searchParams.get("performedBy");
    const limit = Math.min(Number(searchParams.get("limit")) || 50, 200);
    const offset = Number(searchParams.get("offset")) || 0;

    const conditions = [
      eq(branches.companyId, tenant.id),
      ...(branchId ? [eq(inventoryMovements.branchId, branchId)] : []),
    ];

    if (typeParam) {
      const types = typeParam.split(",");
      conditions.push(inArray(inventoryMovements.type, types as any));
    }

    if (dateFrom) {
      conditions.push(gte(inventoryMovements.timestamp, new Date(dateFrom)));
    }

    if (dateTo) {
      const end = new Date(dateTo);
      end.setHours(23, 59, 59, 999);
      conditions.push(lte(inventoryMovements.timestamp, end));
    }

    if (itemId) {
      conditions.push(eq(inventoryMovements.itemId, itemId));
    }

    if (performedBy) {
      conditions.push(eq(inventoryMovements.performedBy, performedBy));
    }

    const { count, movements } = await withCompanyContext(
      { companyId: tenant.id, branchId: branchId ?? null, actorId: user.id },
      async (tx) => {
        const [{ count }] = await tx.select({ count: sql<number>`count(*)` })
          .from(inventoryMovements)
          .innerJoin(branches, eq(inventoryMovements.branchId, branches.id))
          .where(and(...conditions));

        const rows = await tx.select({
          id: inventoryMovements.id,
          branchId: inventoryMovements.branchId,
          itemId: inventoryMovements.itemId,
          batchId: inventoryMovements.batchId,
          type: inventoryMovements.type,
          quantityChange: inventoryMovements.quantityChange,
          reason: inventoryMovements.reason,
          performedBy: inventoryMovements.performedBy,
          timestamp: inventoryMovements.timestamp,
          itemName: inventoryItems.name,
          itemSku: inventoryItems.sku,
          batchNumber: inventoryBatches.lotNumber,
          unitCost: inventoryBatches.unitCost,
        })
          .from(inventoryMovements)
          .innerJoin(branches, eq(inventoryMovements.branchId, branches.id))
          .leftJoin(inventoryItems, eq(inventoryMovements.itemId, inventoryItems.id))
          .leftJoin(inventoryBatches, eq(inventoryMovements.batchId, inventoryBatches.id))
          .where(and(...conditions))
          .orderBy(desc(inventoryMovements.timestamp))
          .limit(limit)
          .offset(offset);

        return { count, movements: rows };
      }
    );

    return NextResponse.json({
      movements: movements.map((m) => ({ ...m, quantityChange: Number(m.quantityChange) })),
      total: count,
      limit,
      offset,
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Failed to fetch movements", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
