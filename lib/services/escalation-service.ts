import { db } from '@/lib/db';
import { incidents } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';

export interface EscalationLevel {
    afterMinutes: number;
    triggerAfterMinutes?: number;
    level?: number;
    triggerCondition?: string;
    notifyRoles?: string[];
    message?: string;
    channel?: string;
    role?: string;
    userId?: string;
    notificationTemplate?: string;
    action?: string;
}

export interface IncidentData {
  id: string;
  title: string;
  severity?: string;
  status?: string;
  companyId?: string;
  branchId?: string;
  userId?: string;
  description?: string;
  [key: string]: unknown;
}

/**
 * EscalationService - Manages incident escalation chains
 * 
 * Responsibilities:
 * - Schedule escalation levels with delays
 * - Send notifications to appropriate roles
 * - Track escalation history
 * - Cancel escalations when incidents are resolved
 */

/**
 * Ordena los niveles de escalación por `triggerAfterMinutes` (y `level` como
 * desempate) y calcula el delta incremental de espera respecto al nivel previo.
 *
 * Ejemplo: nivel 1 a 15 min y nivel 2 a 30 min → esperas de 15 min y 15 min
 * (total 30 min en lugar de 45 min).
 */
export function computeIncrementalEscalationDelays(
    chain: EscalationLevel[]
): Array<{ level: EscalationLevel; deltaMinutes: number; targetMinutes: number }> {
    if (!Array.isArray(chain) || chain.length === 0) return [];

    const sorted = [...chain].sort((a, b) => {
        const minA = Math.max(0, Number(a.triggerAfterMinutes ?? a.afterMinutes ?? 0) || 0);
        const minB = Math.max(0, Number(b.triggerAfterMinutes ?? b.afterMinutes ?? 0) || 0);
        if (minA !== minB) return minA - minB;
        return (a.level ?? 0) - (b.level ?? 0);
    });

    let elapsedMinutes = 0;
    return sorted.map((level) => {
        const targetMinutes = Math.max(
            0,
            Number(level.triggerAfterMinutes ?? level.afterMinutes ?? 0) || 0
        );
        const deltaMinutes = Math.max(0, targetMinutes - elapsedMinutes);
        elapsedMinutes = Math.max(elapsedMinutes, targetMinutes);
        return { level, deltaMinutes, targetMinutes };
    });
}

// In-memory store for scheduled escalations
// In production, use a proper job queue like BullMQ or pg-boss
const scheduledEscalations = new Map<string, NodeJS.Timeout[]>();

export class EscalationService {
    /**
     * Triggers an escalation chain for an incident
     * 
     * @param incident - The incident to escalate
     * @param chain - Escalation chain configuration from logicRule
     */
    static async triggerEscalation(incident: IncidentData, chain: EscalationLevel[]) {
        try {
            console.log(`[EscalationService] Triggering escalation for incident ${incident.id}`);

            if (!Array.isArray(chain) || chain.length === 0) {
                console.log('[EscalationService] No escalation chain provided');
                return;
            }

            // Cancel any existing escalations for this incident
            await this.cancelEscalation(incident.id);

            const timeouts: NodeJS.Timeout[] = [];

            // Schedule each level
            for (const level of chain) {
                const delayMs = (level.triggerAfterMinutes || 0) * 60 * 1000;

                const timeout = setTimeout(async () => {
                    await this.executeEscalationLevel(incident.id, level);
                }, delayMs);

                timeouts.push(timeout);
            }

            // Store timeouts for potential cancellation
            scheduledEscalations.set(incident.id, timeouts);

            console.log(`[EscalationService] Scheduled ${chain.length} escalation level(s)`);
        } catch (error) {
            console.error('[EscalationService] Error triggering escalation:', error);
        }
    }

    /**
     * Executes a single escalation level
     * Public for Workflow Engine usage
     */
    public static async executeEscalationLevel(incidentId: string, level: EscalationLevel) {
        try {
            console.log(`[EscalationService] Executing escalation level ${level.level} for incident ${incidentId}`);

            // Get current incident status
            const [incident] = await db
                .select()
                .from(incidents)
                .where(eq(incidents.id, incidentId))
                .limit(1);

            if (!incident) {
                console.log('[EscalationService] Incident not found, skipping escalation');
                return;
            }

            // Don't escalate if already resolved
            if (incident.status === 'RESOLVED') {
                console.log('[EscalationService] Incident already resolved, skipping escalation');
                return;
            }

            // Check trigger condition if specified
            if (level.triggerCondition) {
                const shouldTrigger = this.evaluateTriggerCondition(
                    level.triggerCondition,
                    incident
                );
                if (!shouldTrigger) {
                    console.log('[EscalationService] Trigger condition not met, skipping level');
                    return;
                }
            }

            // Send notifications to roles
            if (level.notifyRoles && Array.isArray(level.notifyRoles)) {
                await this.notifyRoles(
                    incident.branchId,
                    level.notifyRoles,
                    await this.buildLevelMessage(level, incident),
                    level.channel || 'whatsapp'
                );
            }

            // Update incident status
            await db
                .update(incidents)
                .set({
                    status: 'ESCALATED',
                    metadata: {
                        ...(incident.metadata as any),
                        lastEscalationLevel: level.level,
                        lastEscalationAt: new Date().toISOString(),
                    },
                })
                .where(eq(incidents.id, incidentId));

            console.log(`[EscalationService] Escalation level ${level.level} executed successfully`);
        } catch (error) {
            console.error('[EscalationService] Error executing escalation level:', error);
        }
    }

    /**
     * Evaluates a trigger condition for escalation.
     * Supports all Builder conditions: `immediate`, `remediation_failed`,
     * `no_response`, `no_technician_response`, and legacy `not_resolved_after_time`.
     */
    public static evaluateTriggerCondition(condition: string, incident: IncidentData): boolean {
        try {
            if (incident.status === 'RESOLVED') {
                return false;
            }

            const metadata = (incident.metadata ?? {}) as Record<string, unknown>;

            switch (condition) {
                case 'immediate':
                    return true;

                case 'remediation_failed': {
                    const attempts = Number(metadata.remediationAttempts ?? 0);
                    const maxAttempts = Number(metadata.remediationMaxAttempts ?? 0);
                    return Boolean(
                        metadata.remediationFailed === true ||
                        metadata.remediationTimedOut === true ||
                        (maxAttempts > 0 && attempts >= maxAttempts)
                    );
                }

                case 'no_response':
                    return !metadata.acknowledgedAt && !metadata.respondedAt;

                case 'no_technician_response':
                    return (
                        !metadata.technicianRespondedAt &&
                        !metadata.externalServiceConfirmedAt
                    );

                case 'not_resolved_after_time':
                default:
                    return true;
            }
        } catch (error) {
            console.error('[EscalationService] Error evaluating trigger condition:', error);
            return false;
        }
    }

    /**
     * Sends notifications to users with specified roles across whatsapp, email, or in-app
     * via NotificationDispatcher.
     */
    static async notifyRoles(
        branchId: string,
        roles: string[],
        message: string,
        channel: string = 'whatsapp'
    ) {
        try {
            console.log(`[EscalationService] Notifying roles: ${roles.join(', ')} via ${channel}`);

            // Get users with these roles in the branch
            const { users, branches } = await import('@/lib/db/schema');
            const { inArray, and, or, eq, isNull } = await import('drizzle-orm');

            const [branch] = await db
                .select({ companyId: branches.companyId })
                .from(branches)
                .where(eq(branches.id, branchId))
                .limit(1);

            if (!branch?.companyId) {
                console.warn(`[EscalationService] Sucursal ${branchId} sin empresa; no se notifica`);
                return;
            }

            // Alcance: la empresa dueña de la sucursal. Se incluyen los usuarios
            // sin sucursal asignada (roles corporativos como ADMIN/OWNER) y se excluyen
            // los de otras sucursales para no filtrar el aviso a otro tenant.
            const usersToNotify = await db
                .select()
                .from(users)
                .where(and(
                    inArray(users.role, roles as any[]),
                    eq(users.companyId, branch.companyId),
                    or(eq(users.branchId, branchId), isNull(users.branchId)),
                    isNull(users.deletedAt)
                ));

            if (usersToNotify.length === 0) {
                console.log('[EscalationService] No users found with specified roles');
                return;
            }

            const normalizedChannel = (channel || 'whatsapp').trim().toLowerCase();
            const resolvedChannel: 'whatsapp' | 'email' | 'in-app' =
                normalizedChannel === 'email'
                    ? 'email'
                    : normalizedChannel === 'in-app' || normalizedChannel === 'in_app'
                      ? 'in-app'
                      : 'whatsapp';

            const { NotificationDispatcher } = await import('./notification-dispatcher');
            const title = 'Alerta de incidente';
            const template = {
                id: 'incident_escalation_direct',
                name: 'Alerta de Escalación',
                eventType: 'incident' as const,
                channels: [resolvedChannel],
                whatsappTemplate: message,
                emailSubject: title,
                emailBody: `<p>${message.replace(/\n/g, '<br/>')}</p>`,
                inAppTitle: title,
                inAppMessage: message,
            };

            for (const user of usersToNotify) {
                try {
                    await NotificationDispatcher.deliverChannel(
                        resolvedChannel,
                        {
                            userId: user.id,
                            title,
                            message,
                            type: 'warning',
                            eventType: 'incident',
                            metadata: {
                                incidentTitle: message,
                                severity: 'HIGH',
                                branchId,
                            },
                        },
                        template,
                        {
                            id: user.id,
                            name: user.name ?? null,
                            email: user.email,
                            phone: user.phone ?? null,
                            whatsappPhone: user.whatsappPhone ?? user.phone ?? null,
                            role: user.role ?? null,
                            companyId: user.companyId ?? branch.companyId,
                            branchId: user.branchId ?? null,
                        }
                    );
                } catch (err) {
                    console.error(
                        `[EscalationService] Failed to deliver ${resolvedChannel} to ${user.email}:`,
                        err
                    );
                }
            }
        } catch (error) {
            console.error('[EscalationService] Error notifying roles:', error);
        }
    }

    /**
     * Formats an escalation message with incident context
     */
    /**
     * Texto del aviso de un nivel de escalacion.
     *
     * `formatMessage` asume un `template` string y hace `template.replace`; los
     * niveles sin `message` en la cadena de escalacion llegaban con `undefined`
     * y reventaban la escalacion entera dentro del `catch` de arriba, que la
     * tragaba en silencio: nadie recibia el aviso y nada lo delataba salvo un
     * log. Cuando el nivel no trae texto propio se usa la plantilla de
     * escalacion, que es justamente para lo que se escribio.
     */
    private static async buildLevelMessage(
        level: EscalationLevel,
        incident: IncidentData
    ): Promise<string> {
        if (level.message) {
            return this.formatMessage(level.message, incident);
        }

        const { renderIncidentTemplate } = await import(
            '@/lib/whatsapp/templates/incident-templates'
        );
        const { IncidentEngine } = await import('./incident-engine');

        const vars = await IncidentEngine.buildTemplateVars({
            title: incident.title,
            severity: incident.severity ?? 'WARNING',
            branchId: incident.branchId as string,
            createdAt: (incident.createdAt as Date) ?? new Date(),
            resolution: null,
            resolvedAt: null,
        } as any);

        return renderIncidentTemplate('escalation', vars).whatsapp;
    }

    private static formatMessage(template: string, incident: IncidentData): string {
        let message = template;

        // Replace placeholders
        const metadata = incident.metadata as any;

        message = message.replace(/{incident_id}/g, incident.id);
        message = message.replace(/{severity}/g, incident.severity);
        message = message.replace(/{title}/g, incident.title);
        message = message.replace(/{value}/g, metadata?.value || 'N/A');
        message = message.replace(/{employee_name}/g, metadata?.employeeName || 'Unknown');
        message = message.replace(/{ai_result\.detectedIssues}/g, metadata?.aiResult?.detectedIssues || 'N/A');
        message = message.replace(/{ai_result\.analysis}/g, metadata?.aiResult?.reason || 'N/A');

        return message;
    }

    /**
     * Cancels all pending escalations for an incident
     */
    static async cancelEscalation(incidentId: string) {
        try {
            const timeouts = scheduledEscalations.get(incidentId);

            if (timeouts) {
                timeouts.forEach(timeout => clearTimeout(timeout));
                scheduledEscalations.delete(incidentId);
                console.log(`[EscalationService] Cancelled escalations for incident ${incidentId}`);
            }
        } catch (error) {
            console.error('[EscalationService] Error cancelling escalation:', error);
        }
    }

    /**
     * Manually escalate an incident to the next level
     */
    static async manualEscalate(
        incidentId: string,
        targetLevel: number,
        escalatedBy: string
    ) {
        try {
            const [incident] = await db
                .select()
                .from(incidents)
                .where(eq(incidents.id, incidentId))
                .limit(1);

            if (!incident) {
                throw new Error('Incident not found');
            }

            const escalationChain = incident.escalationChain as any[];
            if (!escalationChain || !Array.isArray(escalationChain)) {
                throw new Error('No escalation chain configured');
            }

            const level = escalationChain.find(l => l.level === targetLevel);
            if (!level) {
                throw new Error(`Escalation level ${targetLevel} not found`);
            }

            // Execute the level immediately
            await this.executeEscalationLevel(incidentId, level);

            // Log manual escalation
            await db
                .update(incidents)
                .set({
                    metadata: {
                        ...(incident.metadata as any),
                        manualEscalation: {
                            level: targetLevel,
                            by: escalatedBy,
                            at: new Date().toISOString(),
                        },
                    },
                })
                .where(eq(incidents.id, incidentId));

            console.log(`[EscalationService] Manual escalation to level ${targetLevel} completed`);
        } catch (error) {
            console.error('[EscalationService] Error in manual escalation:', error);
            throw error;
        }
    }
}
