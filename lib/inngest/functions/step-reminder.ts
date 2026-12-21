import { inngest } from "@/lib/inngest/client";
import { db } from "@/lib/db";
import { incidents, workflowInstances } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { EscalationService } from "@/lib/services/escalation-service";

export interface WorkflowReminderEventData {
  instanceId: string;
  branchId: string;
  stepId?: string;
  incidentId?: string;
  delaySeconds?: number;
  message: string;
  targetRoles?: string[];
  channel?: string;
  userId?: string;
}

const MAX_REMINDER_DELAY_SECONDS = 7 * 24 * 60 * 60; // 7 días

export function clampReminderDelaySeconds(rawDelay: unknown): number {
  const numeric = typeof rawDelay === "number" ? rawDelay : Number(rawDelay);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.min(Math.round(numeric), MAX_REMINDER_DELAY_SECONDS);
}

/**
 * Entrega el recordatorio si el incidente / flujo sigue activo.
 * Exportado como función pura de servicio para facilitar tests unitarios sin Inngest Dev Server.
 */
export async function deliverWorkflowReminder(data: WorkflowReminderEventData): Promise<{
  delivered: boolean;
  skipped: boolean;
  reason?: string;
  roles?: string[];
  channel?: string;
}> {
  if (data.incidentId) {
    const incident = await db.query.incidents.findFirst({
      where: eq(incidents.id, data.incidentId),
      columns: { status: true },
    });
    if (!incident || incident.status === "RESOLVED") {
      return { delivered: false, skipped: true, reason: "incident_resolved" };
    }
  } else if (data.instanceId) {
    const instance = await db.query.workflowInstances.findFirst({
      where: eq(workflowInstances.id, data.instanceId),
      columns: { status: true },
    });
    if (instance && (instance.status === "COMPLETED" || instance.status === "CANCELLED")) {
      return { delivered: false, skipped: true, reason: "instance_closed" };
    }
  }

  const roles =
    Array.isArray(data.targetRoles) && data.targetRoles.length > 0
      ? data.targetRoles
      : ["GERENTE"];
  const channel = data.channel || "whatsapp";
  const body = data.message?.trim() || "Recordatorio pendiente de flujo operativo";

  await EscalationService.notifyRoles(
    data.branchId,
    roles,
    `⏰ Recordatorio: ${body}`,
    channel
  );

  return { delivered: true, skipped: false, roles, channel };
}

export const stepReminderFn = inngest.createFunction(
  {
    id: "workflow-step-reminder",
    triggers: [{ event: "workflow/reminder.requested" }],
    cancelOn: [
      {
        event: "incident/resolved",
        if: "event.data.incidentId != null && event.data.incidentId == async.data.incidentId",
      },
    ],
    retries: 2,
  },
  async ({ event, step }) => {
    const data = event.data as WorkflowReminderEventData;
    const delaySeconds = clampReminderDelaySeconds(data.delaySeconds);

    if (delaySeconds > 0) {
      await step.sleep("wait-reminder-delay", `${delaySeconds}s`);
    }

    return await step.run("deliver-workflow-reminder", async () => {
      return await deliverWorkflowReminder(data);
    });
  }
);
