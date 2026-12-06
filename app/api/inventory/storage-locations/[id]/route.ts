import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hasPermission, type Role } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { storageLocations } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { z } from "zod";

const locationSchema = z.object({
    name: z.string().min(1).optional(),
    type: z.enum(['DRY_STORAGE', 'REFRIGERATOR', 'FREEZER', 'BAR', 'KITCHEN', 'PRODUCTION', 'PACKAGING', 'OTHER']).optional(),
    orgType: z.enum(['CENTRAL', 'BRANCH', 'VIRTUAL', 'TRANSIT']).optional(),
    sortOrder: z.number().int().min(0).max(9999).nullable().optional(),
    active: z.boolean().optional(),
});

export async function GET(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json(
                { error: "No autorizado" },
                { status: 401 }
            );
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "read")) {
            return NextResponse.json({ error: "No tienes permisos para consultar ubicaciones" }, { status: 403 });
        }

        const { id } = await params;
        const location = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, (tx) =>
            tx.query.storageLocations.findFirst({
                where: and(
                    eq(storageLocations.id, id),
                    eq(storageLocations.companyId, session.user.companyId!)
                ),
            })
        );

        if (!location) {
            return NextResponse.json(
                { error: "Ubicación no encontrada" },
                { status: 404 }
            );
        }

        if (location.branchId) {
            const scope = resolveBranchScope(role, session.user.branchId ?? null, location.branchId);
            if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== location.branchId)) {
                return NextResponse.json({ error: "No tienes permisos sobre esta sucursal" }, { status: 403 });
            }
        }

        return NextResponse.json({
            success: true,
            location,
        });

    } catch (error) {
        console.error("Get storage location error:", error);
        return NextResponse.json(
            { error: "Error al obtener ubicación" },
            { status: 500 }
        );
    }
}

export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json(
                { error: "No autorizado" },
                { status: 401 }
            );
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "update")) {
            return NextResponse.json({ error: "No tienes permisos para editar ubicaciones" }, { status: 403 });
        }

        const { id } = await params;
        const body = await req.json();
        const validatedData = locationSchema.parse(body);

        const outcome = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, async (tx) => {
            const existing = await tx.query.storageLocations.findFirst({
                where: and(
                    eq(storageLocations.id, id),
                    eq(storageLocations.companyId, session.user.companyId!)
                ),
            });

            if (!existing) return { kind: "not_found" as const };

            if (existing.branchId) {
                const scope = resolveBranchScope(role, session.user.branchId ?? null, existing.branchId);
                if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== existing.branchId)) {
                    return { kind: "forbidden" as const };
                }
            }

            const [updated] = await tx.update(storageLocations)
                .set({
                    ...validatedData,
                    updatedAt: new Date(),
                })
                .where(and(eq(storageLocations.id, id), eq(storageLocations.companyId, session.user.companyId!)))
                .returning();

            return { kind: "ok" as const, location: updated };
        });

        if (outcome.kind === "not_found") {
            return NextResponse.json({ error: "Ubicación no encontrada" }, { status: 404 });
        }
        if (outcome.kind === "forbidden") {
            return NextResponse.json({ error: "No tienes permisos sobre esta sucursal" }, { status: 403 });
        }

        return NextResponse.json({
            success: true,
            location: outcome.location,
        });

    } catch (error) {
        console.error("Update storage location error:", error);

        if (error instanceof z.ZodError) {
            return NextResponse.json(
                { error: "Datos inválidos", details: error.issues },
                { status: 400 }
            );
        }

        return NextResponse.json(
            { error: "Error al actualizar ubicación" },
            { status: 500 }
        );
    }
}

export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.companyId) {
            return NextResponse.json(
                { error: "No autorizado" },
                { status: 401 }
            );
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "delete")) {
            return NextResponse.json({ error: "No tienes permisos para eliminar ubicaciones" }, { status: 403 });
        }

        const { id } = await params;

        const outcome = await withCompanyContext({ companyId: session.user.companyId, actorId: session.user.id }, async (tx) => {
            const existing = await tx.query.storageLocations.findFirst({
                where: and(
                    eq(storageLocations.id, id),
                    eq(storageLocations.companyId, session.user.companyId!)
                ),
            });

            if (!existing) return { kind: "not_found" as const };

            if (existing.branchId) {
                const scope = resolveBranchScope(role, session.user.branchId ?? null, existing.branchId);
                if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== existing.branchId)) {
                    return { kind: "forbidden" as const };
                }
            }

            await tx.update(storageLocations)
                .set({
                    active: false,
                    updatedAt: new Date(),
                })
                .where(and(eq(storageLocations.id, id), eq(storageLocations.companyId, session.user.companyId!)));

            return { kind: "ok" as const };
        });

        if (outcome.kind === "not_found") {
            return NextResponse.json({ error: "Ubicación no encontrada" }, { status: 404 });
        }
        if (outcome.kind === "forbidden") {
            return NextResponse.json({ error: "No tienes permisos sobre esta sucursal" }, { status: 403 });
        }

        return NextResponse.json({
            success: true,
            message: "Ubicación eliminada",
        });

    } catch (error) {
        console.error("Delete storage location error:", error);
        return NextResponse.json(
            { error: "Error al eliminar ubicación" },
            { status: 500 }
        );
    }
}
