import { NextRequest } from "next/server";
import { BranchService } from "@/lib/services/branch-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const BRANCH_MANAGERS_READ_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
    "READONLY",
]);

export async function GET(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        const { user } = await requireAuth();
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Empresa no asignada."));
        }

        const role = user.role as Role;
        if (!BRANCH_MANAGERS_READ_ROLES.has(role)) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permisos para consultar gerentes de sucursal.")
            );
        }

        const { searchParams } = new URL(req.url);
        const requestedBranchId = searchParams.get("branchId") || null;

        const scope = resolveBranchScope(role, user.branchId ?? tenant.branchId ?? null, requestedBranchId);
        if (
            scope.kind === "NONE" ||
            (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId)
        ) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permisos para consultar gerentes de otra sucursal.")
            );
        }

        const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
        if (effectiveBranchId) {
            await assertBranchOfCompany(tenant.id, effectiveBranchId);
        }

        const managers = await BranchService.getBranchManagers(tenant.id, effectiveBranchId);
        return ApiHandler.success(managers);
    } catch (error) {
        return ApiHandler.error(error);
    }
}
