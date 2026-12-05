import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeProfiles, employeeContracts } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { isApiError } from "@/lib/api/error";

export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const auth = await requireTenantAuth();
        const employeeId = (await params).id;
        const companyId = auth.tenantId;

        if (auth.user.role === "EMPLEADO" && auth.user.id !== employeeId) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        if (auth.user.id !== employeeId) {
            assertFunctionalPermission(
                auth.user,
                "employees",
                "read_salary",
                "No tienes permisos para consultar contratos y salarios de otros empleados.",
            );
        }

        if (["SUPERVISOR", "GERENTE"].includes(auth.user.role || "")) {
            const employee = await db.query.employeeProfiles.findFirst({
                where: eq(employeeProfiles.userId, employeeId)
            });

            if (!employee) {
                return NextResponse.json({ error: "Employee not found" }, { status: 404 });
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