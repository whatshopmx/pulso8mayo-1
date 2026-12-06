import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { enforceBranchScope, assertBranchOfCompany } from "@/lib/branch-scope";
import { hasPermission, type Role } from "@/lib/permissions";
import { isApiError } from "@/lib/api/error";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { storageLocations } from "@/lib/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { z } from "zod";

const locationSchema = z.object({
    name: z.string().min(1, "Name is required"),
    type: z.enum(['DRY_STORAGE', 'REFRIGERATOR', 'FREEZER', 'BAR', 'KITCHEN', 'PRODUCTION', 'PACKAGING', 'OTHER']).default('DRY_STORAGE'),
    orgType: z.enum(['CENTRAL', 'BRANCH', 'VIRTUAL', 'TRANSIT']).default('CENTRAL'),
    sortOrder: z.number().int().min(0).max(9999).nullable().optional(),
    active: z.boolean().default(true),
    branchId: z.string().optional(),
});

function resolverRol(session: { user: { role?: string } }): Role {
    return (session.user.role as Role | undefined) ?? "EMPLEADO";
}

function resolverAlcance(session: { user: { role?: string; branchId?: string | null } }, requested?: string | null): string | null {
    return enforceBranchScope(resolverRol(session), session.user.branchId, requested);
}

export async function GET(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json(
                { error: "No autorizado" },
                { status: 401 }
            );
        }

        const role = resolverRol(session);
        if (!hasPermission(role, "inventory", "read")) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar ubicaciones" },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const branchId = resolverAlcance(session, searchParams.get("branchId"));
        if (!branchId) {
            return NextResponse.json(
                { error: "Selecciona una sucursal para ver ubicaciones" },
                { status: 400 }
            );
        }
        await assertBranchOfCompany(session.user.companyId, branchId);
        const activeOnly = searchParams.get("active") !== "false";

        const conditions = [
            eq(storageLocations.companyId, session.user.companyId),
            eq(storageLocations.branchId, branchId),
        ];

        if (activeOnly) {
            conditions.push(eq(storageLocations.active, true));
        }

        const locations = await withCompanyContext(
            { companyId: session.user.companyId, branchId, actorId: session.user.id },
            (tx) => tx.select()
                .from(storageLocations)
                .where(and(...conditions))
                .orderBy(sql`${storageLocations.sortOrder} ASC NULLS LAST`, sql`${storageLocations.createdAt} DESC`)
        );

        return NextResponse.json({
            success: true,
            locations,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Get storage locations error:", error);
        return NextResponse.json(
            { error: "Error al obtener ubicaciones" },
            { status: 500 }
        );
    }
}

export async function POST(req: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json(
                { error: "No autorizado" },
                { status: 401 }
            );
        }

        const role = resolverRol(session);
        if (!hasPermission(role, "inventory", "create")) {
            return NextResponse.json(
                { error: "No tienes permisos para crear ubicaciones" },
                { status: 403 }
            );
        }

        const body = await req.json();
        const { branchId: requestedBranchId, ...validatedData } = locationSchema.parse(body);
        const branchId = resolverAlcance(session, requestedBranchId ?? null);
        if (!branchId) {
            return NextResponse.json(
                { error: "Selecciona una sucursal para crear la ubicación" },
                { status: 400 }
            );
        }
        await assertBranchOfCompany(session.user.companyId, branchId);

        const [location] = await withCompanyContext(
            { companyId: session.user.companyId, branchId, actorId: session.user.id },
            (tx) => tx.insert(storageLocations).values({
                companyId: session.user.companyId!,
                branchId,
                ...validatedData,
            }).returning()
        );

        return NextResponse.json({
            success: true,
            location,
        });

    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Create storage location error:", error);

        if (error instanceof z.ZodError) {
            return NextResponse.json(
                { error: "Datos inválidos", details: error.issues },
                { status: 400 }
            );
        }

        return NextResponse.json(
            { error: "Error al crear ubicación" },
            { status: 500 }
        );
    }
}
