import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { configChangeLogs, users } from "@/lib/db/schema";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { hasActorPermission } from "@/lib/permissions";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { DEFAULT_TENANT_OPERATING_CONFIG } from "@/lib/services/tenant-config-service";

export async function GET(request: Request) {
  try {
    const { user, tenantId } = await requireTenantAuth();
    if (!hasActorPermission(user, "settings", "read")) throw ApiError.forbidden("No tienes permiso para consultar el historial de configuración.");
    const limit = z.coerce.number().int().min(1).max(100).default(50)
      .parse(new URL(request.url).searchParams.get("limit") ?? undefined);
    const fields = [...Object.keys(DEFAULT_TENANT_OPERATING_CONFIG), "courtesyWasteMonthlyCapCents"];
    const rows = await db.select({
      id: configChangeLogs.id, fieldName: configChangeLogs.fieldName,
      oldValue: configChangeLogs.oldValue, newValue: configChangeLogs.newValue,
      reason: configChangeLogs.reason, performedAt: configChangeLogs.performedAt,
      userId: configChangeLogs.userId, userName: users.name,
    }).from(configChangeLogs)
      .leftJoin(users, and(eq(users.id, configChangeLogs.userId), eq(users.companyId, tenantId)))
      .where(and(eq(configChangeLogs.companyId, tenantId), inArray(configChangeLogs.fieldName, fields)))
      .orderBy(desc(configChangeLogs.performedAt), desc(configChangeLogs.id)).limit(limit);
    return ApiHandler.success(rows);
  } catch (error) { return ApiHandler.error(error); }
}
