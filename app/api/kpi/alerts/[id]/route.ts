import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { kpiService } from "@/lib/services/kpi-service";
import { kpiAlerts, kpiDefinitions, users } from "@/lib/db/schema";
import { db } from "@/lib/db";
import { and, eq } from "drizzle-orm";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

const KPI_ALERT_WRITE_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
]);

async function authorizeAlertMutation(
    sessionUser: { id: string; role?: string | null },
    alertId: string
): Promise<NextResponse | null> {
    const sessionRole = (sessionUser.role ?? "EMPLEADO") as Role;
    if (!KPI_ALERT_WRITE_ROLES.has(sessionRole)) {
        return NextResponse.json(
            { error: "No tienes permiso para gestionar alertas KPI" },
            { status: 403 }
        );
    }

    const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, sessionUser.id))
        .limit(1);

    if (!user || !user.companyId) {
        return NextResponse.json({ error: "User not associated with a company" }, { status: 400 });
    }

    const effectiveRole = (user.role ?? sessionRole) as Role;
    if (!KPI_ALERT_WRITE_ROLES.has(effectiveRole)) {
        return NextResponse.json(
            { error: "No tienes permiso para gestionar alertas KPI" },
            { status: 403 }
        );
    }

    const [alert] = await db
        .select({ id: kpiAlerts.id, branchId: kpiAlerts.branchId })
        .from(kpiAlerts)
        .innerJoin(kpiDefinitions, eq(kpiAlerts.kpiId, kpiDefinitions.id))
        .where(and(eq(kpiAlerts.id, alertId), eq(kpiDefinitions.companyId, user.companyId)))
        .limit(1);
    if (!alert) {
        return NextResponse.json({ error: "KPI alert not found" }, { status: 404 });
    }

    if (alert.branchId) {
        const scope = resolveBranchScope(effectiveRole, user.branchId ?? null, alert.branchId);
        if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== alert.branchId)) {
            return NextResponse.json(
                { error: "No tienes permiso para gestionar alertas KPI de otra sucursal" },
                { status: 403 }
            );
        }
    }

    return null;
}

/**
 * POST /api/kpi/alerts/[id]/acknowledge
 * Acknowledge a KPI alert
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { id } = await params;
        const denied = await authorizeAlertMutation(session.user, id);
        if (denied) return denied;

        const updatedAlert = await kpiService.acknowledgeAlert(id, session.user.id);

        return NextResponse.json({ alert: updatedAlert });
    } catch (error: unknown) {
        console.error("Error acknowledging alert:", error);
        const message = error instanceof Error ? error.message : "Failed to acknowledge alert";
        return NextResponse.json({ error: message }, { status: 500 });
    }
}

/**
 * PUT /api/kpi/alerts/[id]/resolve
 * Resolve a KPI alert
 */
export async function PUT(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const session = await getSession();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const { id } = await params;
        const denied = await authorizeAlertMutation(session.user, id);
        if (denied) return denied;

        const body = await request.json();
        const { resolutionNotes } = body;

        const updatedAlert = await kpiService.resolveAlert(id, session.user.id, resolutionNotes || "");

        return NextResponse.json({ alert: updatedAlert });
    } catch (error: unknown) {
        console.error("Error resolving alert:", error);
        const message = error instanceof Error ? error.message : "Failed to resolve alert";
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
