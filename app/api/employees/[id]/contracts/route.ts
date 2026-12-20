import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeContracts, users } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { isApiError } from "@/lib/api/error";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const SALARY_VIEW_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
]);

export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const auth = await requireTenantAuth();
        const employeeId = (await params).id;
        const companyId = auth.tenantId;
        const role = auth.user.role as Role;
        const isSelf = auth.user.id === employeeId;

        if (!isSelf) {
            if (!SALARY_VIEW_ROLES.has(role)) {
                return NextResponse.json(
                    { error: "No tienes permisos para consultar contratos y salarios de otros empleados." },
                    { status: 403 }
                );
            }
            assertFunctionalPermission(
                auth.user,
                "employees",
                "read_salary",
                "No tienes permisos para consultar contratos y salarios de otros empleados.",
            );

            const scope = resolveBranchScope(role, auth.branchId, null);
            if (scope.kind === "NONE") {
                return NextResponse.json({ error: "Forbidden" }, { status: 403 });
            }

            const targetUser = await db.query.users.findFirst({
                where: and(eq(users.id, employeeId), eq(users.companyId, companyId)),
            });
            if (!targetUser) {
                return NextResponse.json({ error: "Employee not found" }, { status: 404 });
            }
            if (scope.kind === "BRANCH" && targetUser.branchId !== scope.branchId) {
                return NextResponse.json(
                    { error: "No tienes permiso para consultar contratos de empleados de otra sucursal." },
                    { status: 403 }
                );
            }
        }

        const contracts = await db
            .select()
            .from(employeeContracts)
            .where(
                and(
                    eq(employeeContracts.userId, employeeId),
                    eq(employeeContracts.companyId, companyId)
                )
            )
            .orderBy(desc(employeeContracts.startDate));

        return NextResponse.json({
            data: contracts,
            success: true
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching employee contracts:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}