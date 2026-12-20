import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeBenefits, users } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { isApiError } from "@/lib/api/error";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const BENEFITS_WRITE_ROLES: ReadonlySet<Role> = new Set([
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

        if (role === "EMPLEADO" && !isSelf) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
        if (!isSelf) {
            assertFunctionalPermission(
                auth.user,
                "employees",
                "read",
                "No tienes permisos para consultar prestaciones de otros empleados.",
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
                    { error: "No tienes permiso para consultar empleados de otra sucursal." },
                    { status: 403 }
                );
            }
        }

        const benefits = await db
            .select()
            .from(employeeBenefits)
            .where(
                and(
                    eq(employeeBenefits.userId, employeeId),
                    eq(employeeBenefits.companyId, companyId)
                )
            )
            .orderBy(desc(employeeBenefits.startDate));

        return NextResponse.json({
            data: benefits,
            success: true
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching employee benefits:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const auth = await requireTenantAuth();
        const role = auth.user.role as Role;

        if (!BENEFITS_WRITE_ROLES.has(role)) {
            return NextResponse.json({ error: "Forbidden. Insufficient permissions." }, { status: 403 });
        }
        assertFunctionalPermission(
            auth.user,
            "employees",
            "update",
            "No tienes permisos para registrar prestaciones de empleados.",
        );

        const scope = resolveBranchScope(role, auth.branchId, null);
        if (scope.kind === "NONE") {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const employeeId = (await params).id;
        const companyId = auth.tenantId;

        const targetUser = await db.query.users.findFirst({
            where: and(eq(users.id, employeeId), eq(users.companyId, companyId)),
        });
        if (!targetUser) {
            return NextResponse.json({ error: "Employee not found" }, { status: 404 });
        }
        if (scope.kind === "BRANCH" && targetUser.branchId !== scope.branchId) {
            return NextResponse.json(
                { error: "No puedes registrar prestaciones para empleados de otra sucursal." },
                { status: 403 }
            );
        }

        const body = await request.json();

        const newBenefit = await db.insert(employeeBenefits).values({
            userId: employeeId,
            companyId: companyId,
            benefitType: body.benefitType,
            provider: body.provider || null,
            policyNumber: body.policyNumber || null,
            coverageAmount: body.coverageAmount ? Number(body.coverageAmount) : null,
            isActive: body.isActive !== undefined ? body.isActive : true,
            startDate: new Date(body.startDate || new Date()),
            endDate: body.endDate ? new Date(body.endDate) : null,
            employeeContribution: body.employeeContribution ? Number(body.employeeContribution) : 0,
            employerContribution: body.employerContribution ? Number(body.employerContribution) : 0,
            beneficiaries: body.beneficiaries || [],
            createdBy: auth.user.id
        }).returning();

        return NextResponse.json({
            data: newBenefit[0],
            success: true
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error creating employee benefit:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}