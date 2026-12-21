import { inngest } from "@/lib/inngest/client";
import { db } from "@/lib/db";
import { incidents, users, branches, whatsappSessions } from "@/lib/db/schema";
import { eq, and, or, inArray } from "drizzle-orm";
import {
  EscalationService,
  computeIncrementalEscalationDelays,
  type EscalationLevel,
} from "@/lib/services/escalation-service";
import { getWhatsAppClient } from "@/lib/whatsapp/client-factory";

async function sendWhatsAppNotification(userId: string, message: string) {
  const user = await db.query.users.findFirst({
    where: eq(users.id, userId),
  });

  if (!user || !user.whatsappPhone || !user.companyId) {
    console.warn(`User ${userId} missing phone/company. Skipping.`);
    return { sent: false };
  }

  const session = await db.query.whatsappSessions.findFirst({
    where: eq(whatsappSessions.companyId, user.companyId),
  });

  if (!session?.sessionId) {
    console.warn(`No WhatsApp session for company ${user.companyId}.`);
    return { sent: false };
  }

  try {
    const client = await getWhatsAppClient();
    await client.sendMessage({
      sessionId: session.sessionId,
      to: user.whatsappPhone,
      message,
    });
    return { sent: true };
  } catch (error) {
    console.error("Failed to send WhatsApp:", error);
    return { sent: false, error: String(error) };
  }
}

export const handleIncidentWorkflowFn = inngest.createFunction(
  {
    id: "handle-incident",
    triggers: [{ event: "incident/detected" }],
    retries: 2,
  },
  async ({ event, step }) => {
    const { incidentId } = event.data;

    const incident = await step.run("load-incident", async () => {
      const result = await db.query.incidents.findFirst({
        where: eq(incidents.id, incidentId),
      });
      if (!result) throw new Error(`Incident ${incidentId} not found`);
      return result;
    });

    const supervisor = await step.run("find-supervisor", async () => {
      return await db.query.users.findFirst({
        where: and(
          eq(users.branchId, incident.branchId),
          or(eq(users.role, "SUPERVISOR"), eq(users.role, "GERENTE"))
        ),
      });
    });

    if (supervisor) {
      await step.run("notify-supervisor", async () => {
        await sendWhatsAppNotification(
          supervisor.id,
          `🚨 INCIDENTE DETECTADO\n\n${incident.title}\nSeverity: ${incident.severity}\n\nPor favor revisa el dashboard.`
        );
      });
    } else {
      console.warn(`No supervisor found for branch ${incident.branchId}`);
    }

    await step.sleep("wait-30m", "30m");

    const status = await step.run("check-status", async () => {
      const result = await db.query.incidents.findFirst({
        where: eq(incidents.id, incidentId),
        columns: { status: true },
      });
      return result?.status;
    });

    if (status === "RESOLVED") {
      if (supervisor) {
        await step.run("notify-resolved", async () => {
          await sendWhatsAppNotification(supervisor.id, `✅ Incidente ${incident.title} resuelto.`);
        });
      }
      return;
    }

    await step.run("escalate-incident", async () => {
      await db.update(incidents)
        .set({ status: "ESCALATED", updatedAt: new Date() })
        .where(eq(incidents.id, incidentId));
    });

    // Escalate to OWNER / ADMIN even when the branch has no supervisor assigned, using readable branch name
    const branchInfo = await step.run("load-branch-info", async () => {
      if (!incident.branchId) return null;
      return await db.query.branches.findFirst({
        where: eq(branches.id, incident.branchId),
        columns: { id: true, name: true, companyId: true },
      });
    });

    const targetCompanyId = branchInfo?.companyId ?? supervisor?.companyId ?? null;
    const branchDisplayName = branchInfo?.name || incident.branchId || "Sucursal";

    if (targetCompanyId) {
      const escalationTarget = await step.run("find-owner-or-admin", async () => {
        const owner = await db.query.users.findFirst({
          where: and(eq(users.companyId, targetCompanyId), eq(users.role, "OWNER")),
        });
        if (owner) return owner;
        return await db.query.users.findFirst({
          where: and(eq(users.companyId, targetCompanyId), inArray(users.role, ["ADMIN", "SUPER_ADMIN"])),
        });
      });

      if (escalationTarget) {
        await step.run("notify-manager", async () => {
          await sendWhatsAppNotification(
            escalationTarget.id,
            `🔥 INCIDENTE ESCALADO (No Resuelto en 30m)\n\n${incident.title}\nSucursal: ${branchDisplayName}\n\nRequiere atención inmediata.`
          );
        });
      }
    }
  }
);

export const incidentEscalationChainFn = inngest.createFunction(
  {
    id: "incident-escalation-chain",
    triggers: [{ event: "incident/escalation.requested" }],
    cancelOn: [{ event: "incident/resolved", match: "data.incidentId" }],
    retries: 3,
  },
  async ({ event, step }) => {
    const { incidentId, chain } = event.data as {
      incidentId: string;
      chain: EscalationLevel[];
    };

    const schedule = computeIncrementalEscalationDelays(Array.isArray(chain) ? chain : []);

    for (let i = 0; i < schedule.length; i++) {
      const { level, deltaMinutes } = schedule[i];
      const levelId = level.level ?? i + 1;

      if (deltaMinutes > 0) {
        await step.sleep(`level-${levelId}-delay`, `${deltaMinutes}m`);
      }

      const outcome = await step.run(`execute-level-${levelId}`, async () => {
        const currentIncident = await db.query.incidents.findFirst({
          where: eq(incidents.id, incidentId),
          columns: { status: true },
        });

        if (!currentIncident || currentIncident.status === "RESOLVED") {
          return {
            stop: true,
            reason: currentIncident ? "already_resolved" : "not_found",
          };
        }

        await EscalationService.executeEscalationLevel(incidentId, level);
        return { stop: false, reason: null as string | null };
      });

      if (outcome.stop) {
        return { stopped: true, reason: outcome.reason };
      }
    }

    return { stopped: false, levelsProcessed: schedule.length };
  }
);

const MAX_REMEDIATION_TIMEOUT_MINUTES = 7 * 24 * 60; // 7 días

export const incidentRemediationTimeoutFn = inngest.createFunction(
  {
    id: "incident-remediation-timeout",
    triggers: [{ event: "incident/remediation.started" }],
    cancelOn: [{ event: "incident/resolved", match: "data.incidentId" }],
    retries: 2,
  },
  async ({ event, step }) => {
    const { incidentId, timeoutMinutes } = event.data as {
      incidentId?: string;
      timeoutMinutes?: number;
    };
    const numericMinutes = Number(timeoutMinutes);

    if (!incidentId || !Number.isFinite(numericMinutes) || numericMinutes <= 0) {
      return { timedOut: false, skipped: true, reason: "invalid_timeout" };
    }

    const sleepMinutes = Math.min(Math.round(numericMinutes), MAX_REMEDIATION_TIMEOUT_MINUTES);
    await step.sleep("wait-remediation-timeout", `${sleepMinutes}m`);

    return await step.run("enforce-remediation-timeout", async () => {
      const { RemediationService } = await import("@/lib/services/remediation-service");
      return await RemediationService.handleRemediationTimeout(incidentId);
    });
  }
);
