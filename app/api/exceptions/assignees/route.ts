import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, users } from "@/lib/db/schema";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { exceptionBranchScope } from "@/lib/api/exception-access";
import { ApiHandler } from "@/lib/api/response";

/** Names for the exception picker, with the same tenant/branch scope as its feed. */
export async function GET() {
  try {
    const { ctx } = await requirePermissionApi("exceptions", "read");
    const scope = exceptionBranchScope(ctx.userRole, ctx.userBranchId);
    if (scope.kind === "NONE") return ApiHandler.success([]);
    const people = await db.select({
      id: users.id, name: users.name, role: users.role,
      branchId: users.branchId, branchName: branches.name,
    }).from(users).leftJoin(branches, and(
      eq(branches.id, users.branchId), eq(branches.companyId, ctx.userCompanyId),
    )).where(and(
      eq(users.companyId, ctx.userCompanyId), isNull(users.deletedAt),
      scope.kind === "BRANCH" ? eq(users.branchId, scope.branchId) : undefined,
    )).orderBy(asc(users.name), asc(users.id));
    return ApiHandler.success(people);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
