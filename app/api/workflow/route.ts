import { NextResponse } from "next/server";
import { inngest } from "@/lib/inngest/client";
import { withTenantAuth } from "@/lib/api/with-auth";
import { assertBranchOfCompany } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import type { Role } from "@/lib/permissions";
import { db } from "@/lib/db";
import { branches, incidents, workflowInstances } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

const INCIDENT_WORKFLOW_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
]);

interface WorkflowAuth {
  tenantId: string;
  user: { id: string; role: string };
}

const WORKFLOW_EVENT_MAP: Record<
  string,
  { event: string; mapArgs: (args: unknown[], auth: WorkflowAuth) => Record<string, unknown> }
> = {
  executeWorkflow: {
    event: "workflow/execution.created",
    mapArgs: ([instanceId], auth) => ({ instanceId, userId: auth.user.id }),
  },
  handleIncidentWorkflow: {
    event: "incident/detected",
    mapArgs: ([incidentId]) => ({ incidentId }),
  },
  incidentEscalationWorkflow: {
    event: "incident/escalation.requested",
    mapArgs: ([incidentId, chain]) => ({ incidentId, chain }),
  },
  handleClockInWorkflow: {
    event: "shift/clock-in.requested",
    mapArgs: ([branchId, phoneNumber, geolocation], auth) => ({
      userId: auth.user.id,
      branchId,
      phoneNumber,
      geolocation,
    }),
  },
  handleClockOutWorkflow: {
    event: "shift/clock-out.requested",
    mapArgs: ([phoneNumber, geolocation], auth) => ({
      userId: auth.user.id,
      phoneNumber,
      geolocation,
    }),
  },
  handleBreakStartWorkflow: {
    event: "shift/break.start.requested",
    mapArgs: ([phoneNumber, geolocation], auth) => ({
      userId: auth.user.id,
      phoneNumber,
      geolocation,
    }),
  },
  handleBreakEndWorkflow: {
    event: "shift/break.end.requested",
    mapArgs: ([phoneNumber, geolocation], auth) => ({
      userId: auth.user.id,
      phoneNumber,
      geolocation,
    }),
  },
};

export const POST = withTenantAuth(async (req: Request, { auth }) => {
  try {
    const role = auth.user.role as Role;
    if (role === "READONLY") {
      return NextResponse.json(
        { error: "No tienes permisos para disparar flujos operativos." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { workflow, args } = body as { workflow?: unknown; args?: unknown[] };

    if (!workflow || typeof workflow !== "string") {
      return NextResponse.json({ error: "Missing or invalid 'workflow' argument" }, { status: 400 });
    }

    const mapping = WORKFLOW_EVENT_MAP[workflow];
    if (!mapping) {
      return NextResponse.json({ error: `Workflow '${workflow}' not found` }, { status: 404 });
    }

    const normalizedArgs = Array.isArray(args) ? args : [];

    if (workflow === "handleIncidentWorkflow" || workflow === "incidentEscalationWorkflow") {
      if (!INCIDENT_WORKFLOW_ROLES.has(role)) {
        return NextResponse.json(
          { error: "No tienes permisos para disparar flujos de incidentes." },
          { status: 403 }
        );
      }
      const incidentId = normalizedArgs[0];
      if (typeof incidentId !== "string" || !incidentId) {
        return NextResponse.json({ error: "incidentId is required" }, { status: 400 });
      }
      const [incident] = await db
        .select({ id: incidents.id })
        .from(incidents)
        .innerJoin(branches, eq(incidents.branchId, branches.id))
        .where(and(eq(incidents.id, incidentId), eq(branches.companyId, auth.tenantId)))
        .limit(1);
      if (!incident) {
        return NextResponse.json({ error: "Incident not found" }, { status: 404 });
      }
    }

    if (workflow === "executeWorkflow") {
      const instanceId = normalizedArgs[0];
      if (typeof instanceId !== "string" || !instanceId) {
        return NextResponse.json({ error: "instanceId is required" }, { status: 400 });
      }
      const [instance] = await db
        .select({ id: workflowInstances.id })
        .from(workflowInstances)
        .innerJoin(branches, eq(workflowInstances.branchId, branches.id))
        .where(and(eq(workflowInstances.id, instanceId), eq(branches.companyId, auth.tenantId)))
        .limit(1);
      if (!instance) {
        return NextResponse.json({ error: "Workflow instance not found" }, { status: 404 });
      }
    }

    if (workflow === "handleClockInWorkflow") {
      const branchId = normalizedArgs[0];
      if (typeof branchId === "string" && branchId) {
        await assertBranchOfCompany(auth.tenantId, branchId);
      }
    }

    const eventData = mapping.mapArgs(normalizedArgs, auth);

    await inngest.send({
      name: mapping.event,
      data: eventData,
    });

    return NextResponse.json({
      success: true,
      message: `Dispatched workflow ${workflow} as event ${mapping.event}`,
    });
  } catch (error) {
    if (isApiError(error)) {
      return NextResponse.json({ error: error.message }, { status: error.statusCode });
    }
    console.error("Error dispatching workflow:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
});
