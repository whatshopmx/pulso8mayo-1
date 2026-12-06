/**
 * QSR-INV-04 (Task 6) — Servicio de plantillas corporativas de mapeo POS/canal.
 */
import { and, desc, eq } from "drizzle-orm";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { posCsvMappingProfiles } from "@/lib/db/schema";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";
import type { SalesColumnMapping } from "./sales-ingest-pure";

export function isMappingCompatibleWithHeaders(
  mapping: SalesColumnMapping | null | undefined,
  headers: string[],
): mapping is SalesColumnMapping {
  if (!mapping || !mapping.recipeRef || !mapping.quantitySold) return false;
  if (!headers.includes(mapping.recipeRef) || !headers.includes(mapping.quantitySold)) {
    return false;
  }
  return [mapping.productKey, mapping.saleDate, mapping.totalRevenue].every(
    (col) => !col || headers.includes(col),
  );
}

function isUndefinedTableError(error: unknown): boolean {
  let current: unknown = error;
  for (let i = 0; i < 5 && current; i++) {
    if (typeof current === "object" && current !== null) {
      if ((current as { code?: unknown }).code === "42P01") return true;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

export async function getCompanyPosMappingProfiles(
  companyId: string,
  source?: ChannelImportSource,
) {
  try {
    const conditions = [eq(posCsvMappingProfiles.companyId, companyId)];
    if (source) conditions.push(eq(posCsvMappingProfiles.source, source));
    return await withCompanyContext({ companyId }, (tx) =>
      tx
        .select()
        .from(posCsvMappingProfiles)
        .where(and(...conditions))
        .orderBy(desc(posCsvMappingProfiles.isDefault), desc(posCsvMappingProfiles.updatedAt)),
    );
  } catch (error) {
    if (isUndefinedTableError(error)) return [];
    throw error;
  }
}

/**
 * Busca la plantilla corporativa guardada para `(companyId, source)` cuyas
 * columnas existan en `headers`. Devuelve `null` si no hay coincidencia.
 */
export async function resolveCompanyMappingForHeaders(
  companyId: string,
  headers: string[],
  source: ChannelImportSource = "pos",
): Promise<SalesColumnMapping | null> {
  const profiles = await getCompanyPosMappingProfiles(companyId, source);
  for (const profile of profiles) {
    if (isMappingCompatibleWithHeaders(profile.mapping, headers)) {
      return profile.mapping;
    }
  }
  return null;
}

export async function upsertCompanyPosMappingProfile(params: {
  companyId: string;
  source?: ChannelImportSource;
  name?: string;
  mapping: SalesColumnMapping;
  delimiter?: string | null;
  updatedBy: string;
}) {
  const source = params.source ?? "pos";
  const name = params.name?.trim() || "Plantilla Principal";

  return withCompanyContext({ companyId: params.companyId, actorId: params.updatedBy }, async (tx) => {
    const [existing] = await tx
      .select()
      .from(posCsvMappingProfiles)
      .where(
        and(
          eq(posCsvMappingProfiles.companyId, params.companyId),
          eq(posCsvMappingProfiles.source, source),
          eq(posCsvMappingProfiles.isDefault, true),
        ),
      )
      .limit(1);

    if (existing) {
      const [updated] = await tx
        .update(posCsvMappingProfiles)
        .set({
          name,
          mapping: params.mapping,
          delimiter: params.delimiter ?? null,
          updatedBy: params.updatedBy,
          updatedAt: new Date(),
        })
        .where(eq(posCsvMappingProfiles.id, existing.id))
        .returning();
      return updated;
    }

    const [created] = await tx
      .insert(posCsvMappingProfiles)
      .values({
        companyId: params.companyId,
        source,
        name,
        mapping: params.mapping,
        delimiter: params.delimiter ?? null,
        isDefault: true,
        updatedBy: params.updatedBy,
      })
      .returning();
    return created;
  });
}
