import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeTraining, users } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";
import { isApiError } from "@/lib/api/error";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const TRAINING_WRITE_ROLES: ReadonlySet<Role> = new Set([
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
                "No tienes permisos para consultar capacitación de otros empleados.",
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
                    { error: "No tienes permiso para consultar capacitación de empleados de otra sucursal." },
                    { status: 403 }
                );
            }
        }

        const trainings = await db
            .select()
            .from(employeeTraining)
            .where(
                and(
                    eq(employeeTraining.userId, employeeId),
                    eq(employeeTraining.companyId, companyId)
                )
            )
            .orderBy(desc(employeeTraining.startDate));

        return NextResponse.json({
            data: trainings,
            success: true
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching employee training:", error);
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

        if (!TRAINING_WRITE_ROLES.has(role)) {
            return NextResponse.json({ error: "Forbidden. Insufficient permissions." }, { status: 403 });
        }
        assertFunctionalPermission(
            auth.user,
            "employees",
            "update",
            "No tienes permisos para registrar capacitación de empleados.",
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
                { error: "No puedes registrar capacitación para empleados de otra sucursal." },
                { status: 403 }
            );
        }

        const body = await request.json();

        const newTraining = await db.insert(employeeTraining).values({
            userId: employeeId,
            companyId: companyId,
            trainingName: body.trainingName,
            trainingType: body.trainingType || 'TRAINING',
            provider: body.provider || null,
            startDate: new Date(body.startDate || new Date()),
            endDate: body.endDate ? new Date(body.endDate) : null,
            completionDate: body.completionDate ? new Date(body.completionDate) : null,
            expirationDate: body.expirationDate ? new Date(body.expirationDate) : null,
            status: body.status || 'SCHEDULED',
            certificationNumber: body.certificationNumber || null,
            isMandatory: body.isMandatory !== undefined ? body.isMandatory : false,
            cost: body.cost ? Number(body.cost) : 0,
            notes: body.notes || null,
            createdBy: auth.user.id
        }).returning();

        return NextResponse.json({
            data: newTraining[0],
            success: true
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error creating employee training:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}
