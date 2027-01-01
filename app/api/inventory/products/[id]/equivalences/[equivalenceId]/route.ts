import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItemEquivalences } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { hasPermission } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";

type RouteParams = { params: Promise<{ id: string; equivalenceId: string }> };

export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  try {
    const { id, equivalenceId } = await params;
    const tenant = await requireTenant();
    const { user } = await requireAuth();

    if (!hasPermission(user.role, "inventory", "update")) {
      return NextResponse.json(
        { error: "No tienes permisos para eliminar equivalencias de inventario" },
        { status: 403 },
      );
    }

    const companyId = tenant.id ?? user.companyId;
    if (!companyId) {
      return NextResponse.json(
        { error: "Usuario no asignado a una empresa" },
        { status: 403 },
      );
    }

    const deleted = await withCompanyContext(
      { companyId, actorId: user.id },
      async (tx) => {
        const [row] = await tx
          .delete(inventoryItemEquivalences)
          .where(
            and(
              eq(inventoryItemEquivalences.id, equivalenceId),
              eq(inventoryItemEquivalences.itemId, id),
              eq(inventoryItemEquivalences.companyId, companyId),
            ),
          )
          .returning();
        return row ?? null;
      },
    );

    if (!deleted) {
      return NextResponse.json(
        { error: "Equivalencia no encontrada" },
        { status: 404 },
      );
    }

    return NextResponse.json({ message: "Equivalencia eliminada", id: deleted.id });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Failed to delete item equivalence", error);
    return NextResponse.json(
      { error: "Error interno del servidor" },
      { status: 500 },
    );
  }
}
