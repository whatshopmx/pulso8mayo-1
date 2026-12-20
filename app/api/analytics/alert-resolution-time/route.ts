import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { kpiAlerts, kpiDefinitions } from "@/lib/db/schema";
import { eq, sql, and, gte } from "drizzle-orm";
import { headers } from "next/headers";
import { subDays, startOfDay } from "date-fns";
import { resolveBranchScope } from "@/lib/branch-scope";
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

    const scope = resolveBranchScope(userRole, userBranchId, null);
    if (scope.kind === "NONE") {
      return NextResponse.json({
        avgResolutionMinutes: 0,
        avgAcknowledgmentMinutes: 0,
        totalResolved: 0,
        totalActive: 0,
      });
    }

    const searchParams = req.nextUrl.searchParams;
    const period = searchParams.get("period") || "30d";
    const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
    const startDate = startOfDay(subDays(new Date(), days));

    const conditions = [
      eq(kpiDefinitions.companyId, companyId),
      gte(kpiAlerts.createdAt, startDate),
    ];
    if (scope.kind === "BRANCH") {
      conditions.push(eq(kpiAlerts.branchId, scope.branchId));
    }

    const result = await db
      .select({
        avgResolutionMinutes: sql<number>`COALESCE(AVG(EXTRACT(EPOCH FROM (${kpiAlerts.resolvedAt} - ${kpiAlerts.acknowledgedAt})) / 60), 0)`,
        avgAcknowledgmentMinutes: sql<number>`COALESCE(AVG(EXTRACT(EPOCH FROM (${kpiAlerts.acknowledgedAt} - ${kpiAlerts.createdAt})) / 60), 0)`,
        totalResolved: sql<number>`cast(count(*) filter (where ${kpiAlerts.resolvedAt} is not null) as integer)`,
        totalActive: sql<number>`cast(count(*) filter (where ${kpiAlerts.status} = 'ACTIVE') as integer)`,
      })
      .from(kpiAlerts)
      .innerJoin(kpiDefinitions, eq(kpiAlerts.kpiId, kpiDefinitions.id))
      .where(and(...conditions));

    return NextResponse.json({
      avgResolutionMinutes: Math.round(Number(result[0]?.avgResolutionMinutes || 0) * 10) / 10,
      avgAcknowledgmentMinutes: Math.round(Number(result[0]?.avgAcknowledgmentMinutes || 0) * 10) / 10,
      totalResolved: Number(result[0]?.totalResolved || 0),
      totalActive: Number(result[0]?.totalActive || 0),
    });
  } catch (error) {
    console.error("[Alert Resolution Time API] Error:", error);
    return NextResponse.json({ error: "Failed to fetch alert resolution time" }, { status: 500 });
  }
}
