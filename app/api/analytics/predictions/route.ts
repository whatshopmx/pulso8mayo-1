/**
 * Analytics Predictions API
 *
 * GET /api/analytics/predictions        → all branches for the tenant
 * GET /api/analytics/predictions?branchId=X → single branch
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { branches } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { PredictiveScoringService } from "@/lib/services/predictive-scoring-service";
import { enforceBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

const PREDICTIONS_ALLOWED_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

export async function GET(request: NextRequest) {
  try {
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session?.user?.companyId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userRole = ((session.user as any).role || "EMPLEADO") as Role;
    const userBranchId = (session.user as any).branchId as string | undefined;

    if (!PREDICTIONS_ALLOWED_ROLES.has(userRole)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = request.nextUrl;
    const requestedBranchId = searchParams.get("branchId");
    const effectiveBranchId = enforceBranchScope(userRole, userBranchId, requestedBranchId);

    if (requestedBranchId && effectiveBranchId && requestedBranchId !== effectiveBranchId) {
      return NextResponse.json({ error: "Forbidden: branch outside your scope" }, { status: 403 });
    }

    if (effectiveBranchId) {
      // Multi-tenant: verify the branch belongs to this tenant before
      // returning any prediction data for it.
      const [branch] = await db
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(
            eq(branches.id, effectiveBranchId),
            eq(branches.companyId, session.user.companyId),
          ),
        )
        .limit(1);

      if (!branch) {
        return NextResponse.json({ error: "Branch not found" }, { status: 404 });
      }

      const [compliance, merma, rotacion] = await Promise.all([
        PredictiveScoringService.predictComplianceRisk(effectiveBranchId),
        PredictiveScoringService.predictMermaRisk(effectiveBranchId),
        PredictiveScoringService.predictRotacionRisk(effectiveBranchId),
      ]);

      const results = [compliance, merma, rotacion].filter(Boolean);
      return NextResponse.json({ predictions: results });
    }

    // All branches for the tenant (only reachable by COMPANY-scoped roles)
    const predictions = await PredictiveScoringService.predictAll(
      session.user.companyId,
    );

    return NextResponse.json({ predictions });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Predictions API] Error:", error);
    return NextResponse.json(
      { error: "Failed to generate predictions" },
      { status: 500 },
    );
  }
}
