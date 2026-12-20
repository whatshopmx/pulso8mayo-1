import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { inventoryBatches, branches } from "@/lib/db/schema";
import { eq, sql, and, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { enforceBranchScope, getAccessibleBranchIds } from "@/lib/branch-scope";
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
    const rawBranchId = searchParams.get("branchId");
    const requestedBranchId = rawBranchId && rawBranchId !== "all" ? rawBranchId : null;

    const companyBranches = await db
      .select({ id: branches.id, name: branches.name })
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
      return NextResponse.json({ totalValue: 0, itemCount: 0, byBranch: [] });
    }

    const result = await db
      .select({
        totalValue: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0)`,
        itemCount: sql<number>`cast(count(*) as integer)`,
      })
      .from(inventoryBatches)
      .where(
        and(
          sql`${inventoryBatches.unitCost} is not null`,
          inArray(inventoryBatches.branchId, targetBranchIds),
        ),
      );

    const byBranch = await db
      .select({
        branchId: inventoryBatches.branchId,
        totalValue: sql<number>`coalesce(sum(${inventoryBatches.currentQuantity} * ${inventoryBatches.unitCost}), 0)`,
        batchCount: sql<number>`cast(count(*) as integer)`,
      })
      .from(inventoryBatches)
      .where(
        and(
          sql`${inventoryBatches.unitCost} is not null`,
          inArray(inventoryBatches.branchId, targetBranchIds),
        ),
      )
      .groupBy(inventoryBatches.branchId);

    return NextResponse.json({
      totalValue: Number(result[0]?.totalValue || 0),
      itemCount: Number(result[0]?.itemCount || 0),
      byBranch: byBranch.map((b) => ({
        branchId: b.branchId,
        branchName: companyBranches.find((cb) => cb.id === b.branchId)?.name || "Sin nombre",
        totalValue: Number(b.totalValue),
        batchCount: Number(b.batchCount),
      })),
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("[Stock Valuation API] Error:", error);
    return NextResponse.json({ error: "Failed to fetch stock valuation" }, { status: 500 });
  }
}
