import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { branches, kpiAlerts, kpiDefinitions, incidents } from "@/lib/db/schema";
import { eq, and, inArray, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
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

export async function GET() {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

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
      return NextResponse.json({ alertDistribution: [] });
    }

    const companyBranches = await db
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.companyId, companyId));

    const companyBranchIds = companyBranches.map((b) => b.id);
    const targetBranchIds =
      scope.kind === "BRANCH"
        ? companyBranchIds.includes(scope.branchId)
          ? [scope.branchId]
          : []
        : companyBranchIds;

    if (targetBranchIds.length === 0) {
      return NextResponse.json({ alertDistribution: [] });
    }

    const kpiConditions = [
      eq(kpiDefinitions.companyId, companyId),
      eq(kpiAlerts.status, "ACTIVE"),
    ];
    if (scope.kind === "BRANCH") {
      kpiConditions.push(eq(kpiAlerts.branchId, scope.branchId));
    }

    const kpiAlertsByType = await db
      .select({
        alertType: kpiAlerts.alertType,
        count: sql<number>`cast(count(*) as integer)`,
      })
      .from(kpiAlerts)
      .innerJoin(kpiDefinitions, eq(kpiAlerts.kpiId, kpiDefinitions.id))
      .where(and(...kpiConditions))
      .groupBy(kpiAlerts.alertType);

    const incidentsBySeverity = await db
      .select({
        severity: incidents.severity,
        count: sql<number>`cast(count(*) as integer)`,
      })
      .from(incidents)
      .where(
        and(
          sql`${incidents.status} != 'RESOLVED'`,
          inArray(incidents.branchId, targetBranchIds),
        ),
      )
      .groupBy(incidents.severity);

    const alertDistribution = [
      ...kpiAlertsByType.map((a) => ({
        name: a.alertType === "WARNING" ? "KPI Advertencia" : "KPI Crítico",
        value: Number(a.count),
        color: a.alertType === "WARNING" ? "#eab308" : "#ef4444",
      })),
      ...incidentsBySeverity.map((i) => ({
        name:
          i.severity === "CRITICAL"
            ? "Incidente Crítico"
            : i.severity === "WARNING"
              ? "Incidente Advertencia"
              : "Incidente Fatal",
        value: Number(i.count),
        color:
          i.severity === "CRITICAL"
            ? "#dc2626"
            : i.severity === "WARNING"
              ? "#f59e0b"
              : "#7f1d1d",
      })),
    ].filter((a) => a.value > 0);

    return NextResponse.json({ alertDistribution });
  } catch (error) {
    console.error("Error fetching alert distribution:", error);
    return NextResponse.json(
      { error: "Failed to fetch alert distribution" },
      { status: 500 },
    );
  }
}
