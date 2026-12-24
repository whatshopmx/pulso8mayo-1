import type { NextRequest } from "next/server";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany } from "@/lib/branch-scope";
import { resolveEquipmentScope } from "./scope";
import { ApiError } from "@/lib/api/error";

const WRITE_ROLES = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"]);

export async function equipmentRequestAccess(request: NextRequest) {
  const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
  if (!tenant.id) throw ApiError.unauthorized();
  const requested = request.nextUrl.searchParams.get("branchId");
  const intention = requested === "ALL" || requested === "all" ? null : requested ?? tenant.branchId ?? null;
  const scope = resolveEquipmentScope(user.role, user.branchId ?? null, intention);
  if (scope.kind === "BRANCH") await assertBranchOfCompany(tenant.id, scope.branchId);
  return { user, companyId: tenant.id, scope, canWrite: WRITE_ROLES.has(user.role) && scope.kind !== "NONE" };
}
