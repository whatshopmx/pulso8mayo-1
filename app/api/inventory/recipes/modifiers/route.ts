import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryItems, recipeModifiers } from "@/lib/db/schema";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";

const createModifierSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    externalCode: z.string().trim().min(1).max(80),
    action: z.enum(["ADD", "REMOVE", "REPLACE"]),
    itemId: z.string().uuid(),
    replaceItemId: z.string().uuid().nullable().optional(),
    quantity: z.number().positive(),
    unit: z.string().trim().min(1).max(30),
    priceDeltaCents: z.number().int().default(0),
  })
  .refine((v) => v.action !== "REPLACE" || Boolean(v.replaceItemId), {
    message: "replaceItemId es obligatorio para modificadores de tipo REPLACE",
    path: ["replaceItemId"],
  });

export async function GET() {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "read")) {
      return NextResponse.json({ error: "Sin permisos para consultar modificadores" }, { status: 403 });
    }

    const modifiers = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .select()
        .from(recipeModifiers)
        .where(and(eq(recipeModifiers.companyId, tenantId), eq(recipeModifiers.active, true)))
        .orderBy(desc(recipeModifiers.createdAt)),
    );

    return NextResponse.json({ modifiers });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al cargar modificadores" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "manage")) {
      return NextResponse.json({ error: "Sin permisos para configurar modificadores" }, { status: 403 });
    }

    const body = createModifierSchema.parse(await req.json());

    const result = await withCompanyContext({ companyId: tenantId, actorId: user.id }, async (tx) => {
      // Verificar pertenencia multi-tenant del insumo
      const [item] = await tx
        .select({ id: inventoryItems.id })
        .from(inventoryItems)
        .where(and(eq(inventoryItems.id, body.itemId), eq(inventoryItems.companyId, tenantId)))
        .limit(1);
      if (!item) return null;

      if (body.action === "REPLACE" && body.replaceItemId) {
        const [replaceItem] = await tx
          .select({ id: inventoryItems.id })
          .from(inventoryItems)
          .where(and(eq(inventoryItems.id, body.replaceItemId), eq(inventoryItems.companyId, tenantId)))
          .limit(1);
        if (!replaceItem) return null;
      }

      const [created] = await tx
        .insert(recipeModifiers)
        .values({
          companyId: tenantId,
          name: body.name,
          externalCode: body.externalCode,
          action: body.action,
          itemId: body.itemId,
          replaceItemId: body.action === "REPLACE" ? (body.replaceItemId ?? null) : null,
          quantity: body.quantity.toFixed(4),
          unit: body.unit,
          priceDeltaCents: body.priceDeltaCents,
          active: true,
        })
        .returning();
      return created;
    });
    if (!result) {
      return NextResponse.json({ error: "Insumo no encontrado para esta empresa" }, { status: 404 });
    }

    return NextResponse.json({ modifier: result }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Datos inválidos", details: error.issues }, { status: 400 });
    }
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al crear modificador" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "manage")) {
      return NextResponse.json({ error: "Sin permisos para eliminar modificadores" }, { status: 403 });
    }

    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Falta el id del modificador" }, { status: 400 });
    }

    const [updated] = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .update(recipeModifiers)
        .set({ active: false, updatedAt: new Date() })
        .where(and(eq(recipeModifiers.id, id), eq(recipeModifiers.companyId, tenantId)))
        .returning(),
    );

    if (!updated) {
      return NextResponse.json({ error: "Modificador no encontrado" }, { status: 404 });
    }

    return NextResponse.json({ deleted: true, id: updated.id });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al eliminar modificador" }, { status: 500 });
  }
}
