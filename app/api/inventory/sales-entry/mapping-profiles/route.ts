import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";
import {
  getCompanyPosMappingProfiles,
  upsertCompanyPosMappingProfile,
} from "@/lib/services/pos-mapping-profile-service";
import type { ChannelImportSource } from "@/lib/db/schema/channel-integrations";

const VALID_SOURCES = ["pos", "uber", "rappi", "didi", "otros"] as const;

const upsertProfileSchema = z.object({
  source: z.enum(VALID_SOURCES).default("pos"),
  name: z.string().trim().min(1).max(120).optional(),
  delimiter: z.enum([",", ";", "\t"]).nullable().optional(),
  mapping: z.object({
    recipeRef: z.string().trim().min(1),
    quantitySold: z.string().trim().min(1),
    saleDate: z.string().trim().optional(),
    totalRevenue: z.string().trim().optional(),
    productKey: z.string().trim().optional(),
  }),
});

export async function GET(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;
    if (!hasPermission(role, "inventory", "read")) {
      return NextResponse.json(
        { error: "No tienes permisos para consultar plantillas POS" },
        { status: 403 },
      );
    }

    const rawSource = req.nextUrl.searchParams.get("source");
    const source =
      rawSource && (VALID_SOURCES as readonly string[]).includes(rawSource)
        ? (rawSource as ChannelImportSource)
        : undefined;

    const profiles = await getCompanyPosMappingProfiles(tenantId, source);
    return NextResponse.json({ profiles });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Get POS mapping profiles error:", error);
    return NextResponse.json(
      { error: "No se pudieron cargar las plantillas de mapeo POS" },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    const role = user.role as Role;
    if (!hasPermission(role, "inventory", "manage")) {
      return NextResponse.json(
        { error: "No tienes permisos para guardar plantillas corporativas POS" },
        { status: 403 },
      );
    }

    const body = upsertProfileSchema.parse(await req.json());
    const profile = await upsertCompanyPosMappingProfile({
      companyId: tenantId,
      source: body.source,
      name: body.name,
      mapping: body.mapping,
      delimiter: body.delimiter ?? null,
      updatedBy: user.id,
    });

    return NextResponse.json({ profile });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Plantilla de mapeo inválida", details: error.issues },
        { status: 400 },
      );
    }
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Save POS mapping profile error:", error);
    return NextResponse.json(
      { error: "No se pudo guardar la plantilla de mapeo POS" },
      { status: 500 },
    );
  }
}
