import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { getExecutiveSummary, type Period } from "@/lib/services/analytics-service";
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
    const userBranchId = (session.user as { branchId?: string | null }).branchId ?? undefined;

    if (!ANALYTICS_READ_ROLES.has(userRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const searchParams = req.nextUrl.searchParams;
    const period = (searchParams.get("period") as Period | null) ?? "30d";
    const requestedBranchId = searchParams.get("branchId");

    const data = await getExecutiveSummary({
      companyId,
      userRole,
      userBranchId,
      requestedBranchId,
      period,
    });

    return NextResponse.json(data);
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Executive Summary API] Error:", error);
    return NextResponse.json(
      { error: "Failed to fetch executive summary" },
      { status: 500 },
    );
  }
}