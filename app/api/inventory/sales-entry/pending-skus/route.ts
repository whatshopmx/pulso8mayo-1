/**
 * QSR-INV-08 (Task 14b) — Bandeja rápida de resolución para SKUs nuevos
 * (`rowStatus = 'PENDING_SKU'`) llegados por correo, workflow o importación.
 */
import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withCompanyContext } from "@/lib/db/tenant-context";
import {
  channelImportBatches,
  channelImportRows,
  recipes,
} from "@/lib/db/schema";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";
import { upsertChannelSkuMapping } from "@/lib/services/channel-mapping-service";

const resolveSkuSchema = z.object({
  source: z.enum(["pos", "uber", "rappi", "didi", "otros"]).default("pos"),
  channel: z.string().trim().min(1).default("POS"),
  externalProductCode: z.string().trim().min(1),
  recipeId: z.string().uuid(),
});

export async function GET() {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "read")) {
      return NextResponse.json({ error: "Sin permisos para consultar SKUs pendientes" }, { status: 403 });
    }

    const pending = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .select({
          source: channelImportBatches.source,
          externalProductCode: channelImportRows.externalProductCode,
          rowCount: sql<number>`count(*)::int`,
          totalQuantity: sql<string>`coalesce(sum(${channelImportRows.quantity}), 0)`,
        })
        .from(channelImportRows)
        .innerJoin(channelImportBatches, eq(channelImportRows.batchId, channelImportBatches.id))
        .where(
          and(
            eq(channelImportRows.companyId, tenantId),
            eq(channelImportRows.rowStatus, "PENDING_SKU"),
            sql`${channelImportBatches.status} <> 'VOIDED'`,
          ),
        )
        .groupBy(channelImportBatches.source, channelImportRows.externalProductCode),
    );

    return NextResponse.json({ pending });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al consultar SKUs pendientes" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasPermission(user.role as Role, "inventory", "manage")) {
      return NextResponse.json({ error: "Sin permisos para resolver SKUs pendientes" }, { status: 403 });
    }

    const body = resolveSkuSchema.parse(await req.json());

    const [recipe] = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .select({ id: recipes.id, name: recipes.name })
        .from(recipes)
        .where(and(eq(recipes.id, body.recipeId), eq(recipes.companyId, tenantId)))
        .limit(1),
    );
    if (!recipe) {
      return NextResponse.json({ error: "Receta no encontrada para esta empresa" }, { status: 404 });
    }

    const mapping = await upsertChannelSkuMapping({
      companyId: tenantId,
      source: body.source as ChannelImportSource,
      channel: body.channel,
      externalProductCode: body.externalProductCode,
      externalProductName: body.externalProductCode,
      recipeId: recipe.id,
      effectiveFrom: new Date(),
      actorId: user.id,
    });

    const updatedRows = await withCompanyContext({ companyId: tenantId, actorId: user.id }, (tx) =>
      tx
        .update(channelImportRows)
        .set({
          rowStatus: "VALID",
          resolvedMappingVersion: mapping.version,
          errorMessage: null,
        })
        .where(
          and(
            eq(channelImportRows.companyId, tenantId),
            eq(channelImportRows.rowStatus, "PENDING_SKU"),
            eq(channelImportRows.externalProductCode, body.externalProductCode),
          ),
        )
        .returning({ id: channelImportRows.id }),
    );

    return NextResponse.json({
      mapping,
      resolvedRowsCount: updatedRows.length,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Datos inválidos", details: error.issues }, { status: 400 });
    }
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    return NextResponse.json({ error: "Error al resolver SKU pendiente" }, { status: 500 });
  }
}
