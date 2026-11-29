/**
 * INT-01 — Mapeo versionado de producto de canal a receta/SKU.
 *
 * Garantías:
 * 1. Identidad por `(company_id, source, channel, external_product_code)` + versión monotónica.
 * 2. SKU ambiguo (`isAmbiguous: true` o sin destino único) queda `PENDING_AMBIGUOUS`.
 * 3. Crear una nueva versión (`v2`) fija `effectiveUntil` en `v1` y la marca `SUPERSEDED`:
 *    los consumos históricos (`atDate < v2.effectiveFrom`) siguen resolviendo a `v1`
 *    sin remapeo retroactivo.
 */
import { and, desc, eq, isNull, lte, or, gt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { channelSkuMappings } from "@/lib/db/schema";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";
import { ApiError } from "@/lib/api/error";

export type ChannelSkuMappingRow = typeof channelSkuMappings.$inferSelect;

export async function upsertChannelSkuMapping(params: {
  companyId: string;
  source: ChannelImportSource;
  channel: string;
  externalProductCode: string;
  externalProductName?: string | null;
  recipeId?: string | null;
  inventoryItemId?: string | null;
  isAmbiguous?: boolean;
  effectiveFrom: Date;
  actorId: string;
}): Promise<ChannelSkuMappingRow> {
  const code = params.externalProductCode.trim();
  const channel = params.channel.trim();
  if (!code || !channel) {
    throw ApiError.badRequest("channel y externalProductCode son obligatorios.");
  }
  if (Number.isNaN(params.effectiveFrom.getTime())) {
    throw ApiError.badRequest("effectiveFrom inválida.");
  }

  const isAmbiguous =
    params.isAmbiguous === true || (!params.recipeId && !params.inventoryItemId);

  return db.transaction(async (tx) => {
    const [active] = await tx
      .select()
      .from(channelSkuMappings)
      .where(
        and(
          eq(channelSkuMappings.companyId, params.companyId),
          eq(channelSkuMappings.source, params.source),
          eq(channelSkuMappings.channel, channel),
          eq(channelSkuMappings.externalProductCode, code),
          eq(channelSkuMappings.status, "ACTIVE"),
        ),
      )
      .for("update");

    if (active && !isAmbiguous) {
      if (params.effectiveFrom.getTime() <= active.effectiveFrom.getTime()) {
        throw ApiError.conflict(
          "La nueva versión debe tener effectiveFrom posterior a la versión vigente para no remapear históricos.",
        );
      }
      await tx
        .update(channelSkuMappings)
        .set({
          status: "SUPERSEDED",
          effectiveUntil: params.effectiveFrom,
        })
        .where(eq(channelSkuMappings.id, active.id));
    }

    const [maxVer] = await tx
      .select({
        v: sql<number>`COALESCE(MAX(${channelSkuMappings.version}), 0)::int`,
      })
      .from(channelSkuMappings)
      .where(
        and(
          eq(channelSkuMappings.companyId, params.companyId),
          eq(channelSkuMappings.source, params.source),
          eq(channelSkuMappings.channel, channel),
          eq(channelSkuMappings.externalProductCode, code),
        ),
      );
    const nextVersion = Number(maxVer?.v ?? 0) + 1;

    const [created] = await tx
      .insert(channelSkuMappings)
      .values({
        companyId: params.companyId,
        source: params.source,
        channel,
        externalProductCode: code,
        externalProductName: params.externalProductName?.trim() || null,
        version: nextVersion,
        recipeId: isAmbiguous ? null : (params.recipeId ?? null),
        inventoryItemId: isAmbiguous ? null : (params.inventoryItemId ?? null),
        status: isAmbiguous ? "PENDING_AMBIGUOUS" : "ACTIVE",
        effectiveFrom: params.effectiveFrom,
        effectiveUntil: null,
        createdBy: params.actorId,
      })
      .returning();

    return created;
  });
}

/**
 * Resuelve el mapeo vigente en una fecha histórica dada (`atDate`), garantizando
 * que una versión nueva nunca remapea consumos históricos anteriores a su vigencia.
 */
export async function resolveChannelSkuMappingAtDate(params: {
  companyId: string;
  source: ChannelImportSource;
  channel: string;
  externalProductCode: string;
  atDate: Date;
}): Promise<ChannelSkuMappingRow | null> {
  const [row] = await db
    .select()
    .from(channelSkuMappings)
    .where(
      and(
        eq(channelSkuMappings.companyId, params.companyId),
        eq(channelSkuMappings.source, params.source),
        eq(channelSkuMappings.channel, params.channel.trim()),
        eq(channelSkuMappings.externalProductCode, params.externalProductCode.trim()),
        lte(channelSkuMappings.effectiveFrom, params.atDate),
        or(
          isNull(channelSkuMappings.effectiveUntil),
          gt(channelSkuMappings.effectiveUntil, params.atDate),
        ),
      ),
    )
    .orderBy(desc(channelSkuMappings.version))
    .limit(1);

  return row ?? null;
}
