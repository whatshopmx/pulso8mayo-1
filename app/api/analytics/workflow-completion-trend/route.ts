import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { branches, workflowInstances } from "@/lib/db/schema";
import { eq, sql, and, gte, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { subDays, startOfDay, format } from "date-fns";
import { parseCivilDate } from "@/lib/business-date";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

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
    const userBranchId = (session.user as { branchId?: string | null }).branchId ?? null;

    if (!ANALYTICS_READ_ROLES.has(userRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const searchParams = req.nextUrl.searchParams;
    const period = searchParams.get("period") || "30d";
    const rawBranchId = searchParams.get("branchId");
    const requestedBranchId = rawBranchId && rawBranchId !== "all" ? rawBranchId : null;

    const scope = resolveBranchScope(userRole, userBranchId, null);
    if (scope.kind === "NONE") {
      return NextResponse.json({ trend: [] });
    }

    let targetBranchIds: string[];
    if (scope.kind === "BRANCH") {
      if (requestedBranchId && requestedBranchId !== scope.branchId) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      await assertBranchOfCompany(companyId, scope.branchId);
      targetBranchIds = [scope.branchId];
    } else if (requestedBranchId) {
      await assertBranchOfCompany(companyId, requestedBranchId);
      targetBranchIds = [requestedBranchId];
    } else {
      const companyBranches = await db
        .select({ id: branches.id })
        .from(branches)
        .where(eq(branches.companyId, companyId));
      targetBranchIds = companyBranches.map((b) => b.id);
    }

    if (targetBranchIds.length === 0) {
      return NextResponse.json({ trend: [] });
    }

    const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
    const startDate = startOfDay(subDays(new Date(), days));

    const result = await db
      .select({
        date: sql<string>`DATE(${workflowInstances.createdAt})`,
        total: sql<number>`cast(count(*) as integer)`,
        completed: sql<number>`cast(count(*) filter (where ${workflowInstances.status} = 'COMPLETED') as integer)`,
      })
      .from(workflowInstances)
      .where(
        and(
          gte(workflowInstances.createdAt, startDate),
          inArray(workflowInstances.branchId, targetBranchIds),
        ),
      )
      .groupBy(sql`DATE(${workflowInstances.createdAt})`)
      .orderBy(sql`DATE(${workflowInstances.createdAt})`);

    const trend = result.map((r) => ({
      date: format(parseCivilDate(r.date), "MMM dd"),
      rate: r.total > 0 ? Math.round((r.completed / r.total) * 100 * 10) / 10 : 0,
    }));

    return NextResponse.json({ trend });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Workflow Completion Trend API] Error:", error);
    return NextResponse.json(
      { error: "Failed to fetch completion trend" },
      { status: 500 }
    );
  }
}
