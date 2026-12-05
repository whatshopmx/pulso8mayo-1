import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeProfiles, employeeDocuments } from "@/lib/db/schema";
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
                "read",
                "No tienes permisos para consultar documentos de otros empleados.",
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