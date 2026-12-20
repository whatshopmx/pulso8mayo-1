import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeDocuments, users } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { isApiError } from "@/lib/api/error";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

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

        if (role === "EMPLEADO" && !isSelf) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        if (!isSelf) {
            assertFunctionalPermission(
                auth.user,
                "employees",
                "read",
                "No tienes permisos para consultar documentos de otros empleados.",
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
                    { error: "No tienes permiso para consultar documentos de empleados de otra sucursal." },
                    { status: 403 }
                );
            }
        }

        const documents = await db
            .select()
            .from(employeeDocuments)
            .where(
                and(
                    eq(employeeDocuments.userId, employeeId),
                    eq(employeeDocuments.companyId, companyId)
                )
            )
            .orderBy(desc(employeeDocuments.createdAt));

        return NextResponse.json({
            data: documents,
            success: true
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching employee documents:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}