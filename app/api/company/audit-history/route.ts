import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import {
  CONFIG_AUDIT_SOURCES,
  queryIntegratedConfigAudit,
} from "@/lib/company/config-audit-query";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
  source: z.enum(CONFIG_AUDIT_SOURCES).optional(),
  fieldName: z.string().trim().min(1).max(120).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const { user, tenantId } = await requireRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"]);
    assertFunctionalPermission(
      user,
      "companies",
      "update",
      "No tienes permiso para consultar el historial integrado de configuración.",
    );

    const searchParams = request.nextUrl.searchParams;
    const parsed = querySchema.parse({
      limit: searchParams.get("limit") ?? undefined,
      cursor: searchParams.get("cursor") ?? undefined,
      source: searchParams.get("source") ?? undefined,
      fieldName: searchParams.get("fieldName") ?? undefined,
    });

    const data = await queryIntegratedConfigAudit({
      companyId: tenantId,
      actorId: user.id,
      limit: parsed.limit,
      cursor: parsed.cursor,
      source: parsed.source,
      fieldName: parsed.fieldName,
    });

    return NextResponse.json(
      { success: true, data },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return ApiHandler.error(error);
  }
}
