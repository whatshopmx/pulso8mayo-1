import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { configChangeLogs, users } from "@/lib/db/schema";
import { requireRoleAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";

export async function GET(request: Request) {
  try {
    const { user, tenantId } = await requireRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"]);
    assertFunctionalPermission(user, "companies", "read");
    const limit = z.coerce.number().int().min(1).max(100).default(50)
      .parse(new URL(request.url).searchParams.get("limit") ?? undefined);
    const rows = await db.select({
      id: configChangeLogs.id, fieldName: configChangeLogs.fieldName,
      oldValue: configChangeLogs.oldValue, newValue: configChangeLogs.newValue,
      reason: configChangeLogs.reason, performedAt: configChangeLogs.performedAt,
      userId: configChangeLogs.userId, userName: users.name,
    }).from(configChangeLogs)
      .leftJoin(users, and(eq(users.id, configChangeLogs.userId), eq(users.companyId, tenantId)))
      .where(and(eq(configChangeLogs.companyId, tenantId), inArray(configChangeLogs.fieldName, ["company.name", "company.taxId"])))
      .orderBy(desc(configChangeLogs.performedAt), desc(configChangeLogs.id)).limit(limit);
    return ApiHandler.success(rows);
  } catch (error) { return ApiHandler.error(error); }
}
