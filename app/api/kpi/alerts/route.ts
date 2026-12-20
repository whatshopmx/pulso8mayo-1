import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { kpiService } from "@/lib/services/kpi-service";
import { users } from "@/lib/db/schema";
import { db } from "@/lib/db";
import { eq } from "drizzle-orm";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

/**
 * GET /api/kpi/alerts
 * Get active KPI alerts
 */
export async function GET(request: NextRequest) {
    try {
        const session = await getSession();
        if (!session?.user?.id) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // Get user's company and branch
        const [user] = await db
            .select()
            .from(users)
            .where(eq(users.id, session.user.id))
            .limit(1);

        if (!user || !user.companyId) {
            return NextResponse.json({ error: "User not associated with a company" }, { status: 400 });
        }

        const searchParams = request.nextUrl.searchParams;
        const branchIdParam = searchParams.get("branchId");
        const requestedBranchId = branchIdParam && branchIdParam !== "all" ? branchIdParam : null;
        const role = (user.role ?? (session.user as { role?: Role }).role ?? "EMPLEADO") as Role;

        const scope = resolveBranchScope(role, user.branchId ?? null, requestedBranchId);
        if (
            scope.kind === "NONE" ||
            (scope.kind === "BRANCH" && requestedBranchId && requestedBranchId !== scope.branchId)
        ) {
            return NextResponse.json(
                { error: "No tienes permiso para consultar alertas KPI de otra sucursal" },
                { status: 403 }
            );
        }

        const effectiveBranchId = scope.kind === "BRANCH" ? scope.branchId : undefined;
        if (effectiveBranchId) {
            await assertBranchOfCompany(user.companyId, effectiveBranchId);
        }

        const alerts = await kpiService.getActiveAlerts(user.companyId, effectiveBranchId);

        return NextResponse.json({ alerts });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error("Error fetching KPI alerts:", error);
        return NextResponse.json({ error: "Failed to fetch KPI alerts" }, { status: 500 });
    }
}
