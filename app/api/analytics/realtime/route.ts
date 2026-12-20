import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { db } from "@/lib/db";
import { branches, workflowInstances, incidents } from "@/lib/db/schema";
import { eq, sql, and, inArray } from "drizzle-orm";
import { headers } from "next/headers";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const ANALYTICS_READ_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user?.id || !session?.user?.companyId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const companyId = session.user.companyId;
  const userRole = ((session.user as { role?: string }).role || "EMPLEADO") as Role;
  const userBranchId = (session.user as { branchId?: string | null }).branchId ?? null;

  if (!ANALYTICS_READ_ROLES.has(userRole)) {
    return new Response("Forbidden", { status: 403 });
  }

  const searchParams = req.nextUrl.searchParams;
  const rawBranchId = searchParams.get("branchId");
  const requestedBranchId = rawBranchId && rawBranchId !== "all" ? rawBranchId : null;

  const scope = resolveBranchScope(userRole, userBranchId, null);
  let targetBranchIds: string[] = [];

  try {
    if (scope.kind === "BRANCH") {
      if (requestedBranchId && requestedBranchId !== scope.branchId) {
        return new Response("Forbidden", { status: 403 });
      }
      await assertBranchOfCompany(companyId, scope.branchId);
      targetBranchIds = [scope.branchId];
    } else if (scope.kind === "ALL") {
      if (requestedBranchId) {
        await assertBranchOfCompany(companyId, requestedBranchId);
        targetBranchIds = [requestedBranchId];
      } else {
        const companyBranches = await db
          .select({ id: branches.id })
          .from(branches)
          .where(eq(branches.companyId, companyId));
        targetBranchIds = companyBranches.map((b) => b.id);
      }
    }
  } catch (error) {
    if (isApiError(error)) {
      return new Response(error.message, { status: error.statusCode });
    }
    return new Response("Internal Server Error", { status: 500 });
  }

  const encoder = new TextEncoder();
  let isConnected = true;

  const stream = new ReadableStream({
    start(controller) {
      const sendEvent = (event: string, data: unknown) => {
        if (!isConnected) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {}
      };

      const poll = async () => {
        try {
          if (targetBranchIds.length === 0) {
            sendEvent("metrics", {
              activeWorkflows: 0,
              openIncidents: 0,
              timestamp: new Date().toISOString(),
            });
            return;
          }

          const activeWorkflows = await db
            .select({ count: sql<number>`cast(count(*) as integer)` })
            .from(workflowInstances)
            .where(
              and(
                sql`${workflowInstances.status} IN ('IN_PROGRESS', 'PENDING')`,
                inArray(workflowInstances.branchId, targetBranchIds),
              ),
            );

          const openIncidents = await db
            .select({ count: sql<number>`cast(count(*) as integer)` })
            .from(incidents)
            .where(
              and(
                sql`${incidents.status} != 'RESOLVED'`,
                inArray(incidents.branchId, targetBranchIds),
              ),
            );

          sendEvent("metrics", {
            activeWorkflows: Number(activeWorkflows[0]?.count || 0),
            openIncidents: Number(openIncidents[0]?.count || 0),
            timestamp: new Date().toISOString(),
          });
        } catch {}
      };

      sendEvent("connected", { message: "Connected to real-time analytics" });

      poll();
      const interval = setInterval(poll, 30000);

      req.signal.addEventListener("abort", () => {
        isConnected = false;
        clearInterval(interval);
        try { controller.close(); } catch {}
      });
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
