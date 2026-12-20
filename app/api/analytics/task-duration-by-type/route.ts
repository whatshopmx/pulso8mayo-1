import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { workflowAssignments, workflowInstances, workflowTemplates, branches } from "@/lib/db/schema";
import { eq, sql, and, gte, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { enforceBranchScope, getAccessibleBranchIds } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";
import { subDays, startOfDay } from "date-fns";

const ANALYTICS_READ_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

export async function GET(req: NextRequest) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user?.id || !session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const companyId = session.user.companyId;
    const userRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
    const userBranchId = (session.user as { branchId?: string | null }).branchId ?? undefined;

    if (!ANALYTICS_READ_ROLES.has(userRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const searchParams = req.nextUrl.searchParams;
    const period = searchParams.get("period") || "30d";
    const rawBranchId = searchParams.get("branchId");
    const requestedBranchId = rawBranchId && rawBranchId !== "all" ? rawBranchId : null;

    const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
    const startDate = startOfDay(subDays(new Date(), days));

    const companyBranches = await db
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.companyId, companyId));

    const allBranchIds = companyBranches.map((b) => b.id);
    const accessibleBranchIds = getAccessibleBranchIds(userRole, userBranchId, allBranchIds);
    const effectiveBranchId = enforceBranchScope(userRole, userBranchId, requestedBranchId);

    if (effectiveBranchId && !accessibleBranchIds.includes(effectiveBranchId)) {
      return NextResponse.json(
        { error: "Branch does not belong to your company or access scope" },
        { status: 403 },
      );
    }

    const targetBranchIds = effectiveBranchId ? [effectiveBranchId] : accessibleBranchIds;
    if (targetBranchIds.length === 0) {
      return NextResponse.json({ taskTypes: [] });
    }

    const result = await db
      .select({
        complianceType: workflowTemplates.complianceType,
        avgDurationMinutes: sql<number>`COALESCE(AVG(EXTRACT(EPOCH FROM (${workflowAssignments.completedAt} - ${workflowAssignments.createdAt})) / 60), 0)`,
        taskCount: sql<number>`cast(count(*) as integer)`,
      })
      .from(workflowAssignments)
      .innerJoin(workflowInstances, eq(workflowAssignments.instanceId, workflowInstances.id))
      .innerJoin(
        workflowTemplates,
        eq(workflowInstances.workflowTemplateId, sql`cast(${workflowTemplates.id} as text)`)
      )
      .where(
        and(
          eq(workflowAssignments.status, "COMPLETED"),
          gte(workflowAssignments.completedAt, startDate),
          eq(workflowTemplates.companyId, companyId),
          inArray(workflowInstances.branchId, targetBranchIds),
        )
      )
      .groupBy(workflowTemplates.complianceType);

    return NextResponse.json({
      taskTypes: result.map((r) => ({
        complianceType: r.complianceType || "GENERAL",
        avgDurationMinutes: Math.round(Number(r.avgDurationMinutes) * 10) / 10,
        taskCount: Number(r.taskCount),
      })),
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Task Duration By Type API] Error:", error);
    return NextResponse.json({ error: "Failed to fetch task duration by type" }, { status: 500 });
  }
}
