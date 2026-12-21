import { NextRequest } from "next/server";
import { BranchService } from "@/lib/services/branch-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const BRANCH_EMPLOYEES_READ_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
    "READONLY",
]);

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const tenant = await requireTenant();
        const { user } = await requireAuth();
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Empresa no asignada."));
        }

        const role = user.role as Role;
        if (!BRANCH_EMPLOYEES_READ_ROLES.has(role)) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permisos para consultar empleados de sucursal.")
            );
        }

        const { id } = await params;

        const scope = resolveBranchScope(role, user.branchId ?? tenant.branchId ?? null, id);
        if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== id)) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permisos para consultar empleados de otra sucursal.")
            );
        }

        await assertBranchOfCompany(tenant.id, id);

        const employees = await BranchService.getBranchEmployees(id);
        return ApiHandler.success(employees);
    } catch (error) {
        return ApiHandler.error(error);
    }
}
