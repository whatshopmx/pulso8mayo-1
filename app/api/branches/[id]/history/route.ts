import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, configChangeLogs, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { ApiHandler } from "@/lib/api/response";
import { requireRoleAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { branchAuditKey, branchAuditSnapshot } from "@/lib/company/branch-audit-contract";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { user, tenantId } = await requireRoleAuth(["SUPER_ADMIN", "OWNER", "ADMIN"]);
    assertFunctionalPermission(user, "branches", "update");
    const id = z.string().uuid().parse((await params).id);
    const limit = z.coerce.number().int().min(1).max(100).default(50).parse(new URL(request.url).searchParams.get("limit") ?? undefined);
    const [branch] = await db.select({ id: branches.id }).from(branches)
      .where(and(eq(branches.id, id), eq(branches.companyId, tenantId))).limit(1);
    if (!branch) throw ApiError.notFound("Branch not found");
    const rows = await db.select({ id: configChangeLogs.id, fieldName: configChangeLogs.fieldName,
      oldValue: configChangeLogs.oldValue, newValue: configChangeLogs.newValue, reason: configChangeLogs.reason,
      performedAt: configChangeLogs.performedAt, userId: configChangeLogs.userId, userName: users.name,
    }).from(configChangeLogs)
      .leftJoin(users, and(eq(users.id, configChangeLogs.userId), eq(users.companyId, tenantId)))
      .where(and(eq(configChangeLogs.companyId, tenantId), inArray(configChangeLogs.fieldName,
        [branchAuditKey(id, "CREATE"), branchAuditKey(id, "UPDATE"), branchAuditKey(id, "DEACTIVATE")])))
      .orderBy(desc(configChangeLogs.performedAt), desc(configChangeLogs.id)).limit(limit);
    const snapshot = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
      ? branchAuditSnapshot(value as Record<string, unknown>) : null;
    const entries = rows.map(row => ({ ...row, oldValue: snapshot(row.oldValue), newValue: snapshot(row.newValue) }));
    const ids = [...new Set(entries.flatMap(row => [row.oldValue?.managerId, row.newValue?.managerId,
      row.oldValue?.franchiseeUserId, row.newValue?.franchiseeUserId]).filter((value): value is string => typeof value === "string" && value.length > 0))];
    const people = ids.length ? await db.select({ id: users.id, name: users.name }).from(users)
      .where(and(eq(users.companyId, tenantId), inArray(users.id, ids))).limit(400) : [];
    const names = new Map(people.map(person => [person.id, person.name]));
    return ApiHandler.success({ entries, people: Object.fromEntries(ids.map(personId => [personId, names.get(personId) ?? null])) });
  } catch (error) { return ApiHandler.error(error); }
}
