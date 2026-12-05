import { NextRequest, NextResponse } from "next/server";
import { assertFunctionalPermission, requireTenantAuth } from "@/lib/api/with-auth";
import { db } from "@/lib/db";
import { employeeTraining } from "@/lib/db/schema";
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
                "No tienes permisos para consultar capacitación de otros empleados.",
            );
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

        if (!["ADMIN", "GERENTE", "HR", "OWNER", "SUPER_ADMIN"].includes(auth.user.role || "")) {
             return NextResponse.json({ error: "Forbidden. Insufficient permissions." }, { status: 403 });
        }
        assertFunctionalPermission(
            auth.user,
            "employees",
            "update",
            "No tienes permisos para registrar capacitación de empleados.",
        );

        const employeeId = (await params).id;
        const body = await request.json();
        const companyId = auth.tenantId;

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
