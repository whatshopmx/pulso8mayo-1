import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { inventoryAlerts } from "@/lib/db/schema";
import { eq, and } from "drizzle-orm";
import { hasPermission, type Role } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import { z } from "zod";

const updateAlertStatusSchema = z.object({
    status: z.enum(['ACTIVE', 'VIEWED', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED']),
    notes: z.string().optional(),
});

/**
 * PATCH /api/inventory/alerts/history/[id]
 * Update alert status
 */
export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await auth.api.getSession({
            headers: await headers()
        });

        if (!session?.user?.id || !session?.user?.companyId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const role = ((session.user as { role?: Role }).role ?? "EMPLEADO") as Role;
        if (!hasPermission(role, "inventory", "update")) {
            return NextResponse.json({ error: "No tienes permisos para actualizar alertas" }, { status: 403 });
        }

        const { id } = await params;
        const body = await request.json();
        const validated = updateAlertStatusSchema.safeParse(body);

        if (!validated.success) {
            return NextResponse.json(
                { error: "Validation failed", details: validated.error.issues },
                { status: 400 }
            );
        }

        const { status, notes } = validated.data;
        const companyId = session.user.companyId;

        const outcome = await withCompanyContext({ companyId, actorId: session.user.id }, async (tx) => {
            const existing = await tx.query.inventoryAlerts.findFirst({
                where: and(eq(inventoryAlerts.id, id), eq(inventoryAlerts.companyId, companyId)),
            });
            if (!existing) return { kind: "not_found" as const };
            const scope = resolveBranchScope(role, session.user.branchId ?? null, existing.branchId);
            if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== existing.branchId)) {
                return { kind: "forbidden" as const };
            }

            const updateData: any = {
                status,
                updatedAt: new Date(),
            };
            if (notes) updateData.notes = notes;
            if (status === 'VIEWED') updateData.viewedAt = new Date();
            if (status === 'RESOLVED' || status === 'DISMISSED') {
                updateData.resolvedAt = new Date();
                updateData.resolvedBy = session.user.id;
            }

            const [updated] = await tx.update(inventoryAlerts)
                .set(updateData)
                .where(and(eq(inventoryAlerts.id, id), eq(inventoryAlerts.companyId, companyId)))
                .returning();
            return updated ? { kind: "ok" as const, data: updated } : { kind: "not_found" as const };
        });

        if (outcome.kind === "not_found") {
            return NextResponse.json({ error: "Alert not found" }, { status: 404 });
        }
        if (outcome.kind === "forbidden") {
            return NextResponse.json({ error: "No tienes permisos sobre alertas de esta sucursal" }, { status: 403 });
        }

        const updatedAlert = outcome.data;

        return NextResponse.json({
            success: true,
            data: updatedAlert,
        });
    } catch (error) {
        console.error("Failed to update alert status:", error);
        return NextResponse.json(
            { error: "Failed to update alert status" },
            { status: 500 }
        );
    }
}
