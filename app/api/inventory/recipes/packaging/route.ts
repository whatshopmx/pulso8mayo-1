import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { channelPackagingRules, inventoryItems, recipes } from "@/lib/db/schema";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";

const createPackagingSchema = z
  .object({
    channel: z.enum(["DINE_IN", "TAKEOUT", "UBER", "RAPPI", "DIDI", "OTHER"]),
    scope: z.enum(["PER_ORDER", "PER_RECIPE", "PER_CATEGORY"]).default("PER_RECIPE"),
    recipeId: z.string().uuid().nullable().optional(),
    category: z.string().trim().max(80).nullable().optional(),
    itemId: z.string().uuid(),
    quantity: z.number().positive(),
    unit: z.string().trim().min(1).max(30),
  })
  .refine((v) => v.scope !== "PER_CATEGORY" || Boolean(v.category?.trim()), {
    message: "category es obligatoria cuando scope = PER_CATEGORY",
    path: ["category"],
  });

export async function GET() {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "read")) {
      return NextResponse.json({ error: "Sin permisos para consultar empaques" }, { status: 403 });
    }

    const rules = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .select()
        .from(channelPackagingRules)
        .where(and(eq(channelPackagingRules.companyId, tenantId), eq(channelPackagingRules.active, true)))
        .orderBy(desc(channelPackagingRules.createdAt)),
    );

    return NextResponse.json({ rules });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al cargar reglas de empaque" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "manage")) {
      return NextResponse.json({ error: "Sin permisos para configurar empaques" }, { status: 403 });
    }

    const body = createPackagingSchema.parse(await req.json());

    const created = await withCompanyContext({ companyId: tenantId, actorId: user.id }, async (tx) => {
      const [item] = await tx
        .select({ id: inventoryItems.id })
        .from(inventoryItems)
        .where(and(eq(inventoryItems.id, body.itemId), eq(inventoryItems.companyId, tenantId)))
        .limit(1);
      if (!item) return null;

      if (body.scope === "PER_RECIPE" && body.recipeId) {
        const [recipe] = await tx
          .select({ id: recipes.id })
          .from(recipes)
          .where(and(eq(recipes.id, body.recipeId), eq(recipes.companyId, tenantId)))
          .limit(1);
        if (!recipe) return null;
      }

      const [row] = await tx
        .insert(channelPackagingRules)
        .values({
          companyId: tenantId,
          channel: body.channel,
          scope: body.scope,
          recipeId: body.scope === "PER_RECIPE" ? (body.recipeId ?? null) : null,
          category: body.scope === "PER_CATEGORY" ? (body.category ?? null) : null,
          itemId: body.itemId,
          quantity: body.quantity.toFixed(4),
          unit: body.unit,
          active: true,
        })
        .returning();
      return row;
    });
    if (!created) {
      return NextResponse.json({ error: "Insumo de empaque no encontrado para esta empresa" }, { status: 404 });
    }

    return NextResponse.json({ rule: created }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Datos inválidos", details: error.issues }, { status: 400 });
    }
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al crear regla de empaque" }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "manage")) {
      return NextResponse.json({ error: "Sin permisos para eliminar empaques" }, { status: 403 });
    }

    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Falta el id de la regla" }, { status: 400 });
    }

    const [updated] = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .update(channelPackagingRules)
        .set({ active: false, updatedAt: new Date() })
        .where(and(eq(channelPackagingRules.id, id), eq(channelPackagingRules.companyId, tenantId)))
        .returning(),
    );

    if (!updated) {
      return NextResponse.json({ error: "Regla de empaque no encontrada" }, { status: 404 });
    }

    return NextResponse.json({ deleted: true, id: updated.id });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al eliminar regla de empaque" }, { status: 500 });
  }
}
