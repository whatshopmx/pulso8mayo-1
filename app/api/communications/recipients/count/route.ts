import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { users, employeeProfiles } from "@/lib/db/schema";
import { eq, and, isNull, inArray, sql } from "drizzle-orm";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

const RECIPIENT_COUNT_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
]);

/**
 * POST /api/communications/recipients/count
 * Calculates the number of employees that match the given targeting criteria
 */
export async function POST(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        const { user } = await requireAuth();
        if (!tenant.id) {
            return NextResponse.json({ count: 0 });
        }

        const role = user.role as Role;
        if (!RECIPIENT_COUNT_ROLES.has(role)) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar destinatarios de comunicados." },
                { status: 403 }
            );
        }

        const body = await req.json();
        const { targetType, targetIds, targetRoles } = body;

        const scope = resolveBranchScope(role, user.branchId ?? tenant.branchId ?? null, null);
        if (scope.kind === "NONE") {
            return NextResponse.json(
                { error: "Tu usuario no tiene una sucursal asignada." },
                { status: 403 }
            );
        }

        if (
            scope.kind === "BRANCH" &&
            targetType === "BRANCH" &&
            Array.isArray(targetIds) &&
            targetIds.some((branchId: string) => branchId !== scope.branchId)
        ) {
            return NextResponse.json(
                { error: "No tienes permisos para consultar destinatarios de otra sucursal." },
                { status: 403 }
            );
        }

        const conditions = [
            eq(users.companyId, tenant.id),
            isNull(users.deletedAt)
        ];

        if (scope.kind === "BRANCH") {
            conditions.push(eq(users.branchId, scope.branchId));
        }

        // Role filtering
        if (targetRoles && targetRoles.length > 0) {
            conditions.push(inArray(users.role, targetRoles));
        }

        // Branch filtering
        if (targetType === 'BRANCH' && targetIds && targetIds.length > 0) {
            conditions.push(inArray(users.branchId, targetIds));
        }

        // Individual targeting
        if (targetType === 'INDIVIDUAL' && targetIds && targetIds.length > 0) {
            conditions.push(inArray(users.id, targetIds));
        }

        const [{ count }] =
            targetType === 'DEPARTMENT' && targetIds && targetIds.length > 0
                ? await db
                      .select({ count: sql<number>`count(*)::int` })
                      .from(users)
                      .leftJoin(employeeProfiles, eq(users.id, employeeProfiles.userId))
                      .where(and(...conditions, inArray(employeeProfiles.department, targetIds)))
                : await db
                      .select({ count: sql<number>`count(*)::int` })
                      .from(users)
                      .where(and(...conditions));

        return NextResponse.json({ count });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error counting recipients:", error);
        return NextResponse.json({ error: "Error interno" }, { status: 500 });
    }
}
