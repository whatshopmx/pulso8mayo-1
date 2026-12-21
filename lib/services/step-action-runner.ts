import { db } from '@/lib/db';
import { branches, equipmentAlerts } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import {
  normalizeActions,
  type NormalizedAction,
} from '@/lib/workflows/action-normalizer';

export interface StepActionDefinitionCarrier {
  id?: string;
  title?: string;
  actions?: unknown;
}

export interface StepActionRunContext {
  instanceId: string;
  branchId: string;
  companyId?: string | null;
  stepId: string;
  stepTitle?: string;
  stepValue?: unknown;
  userId?: string;
  /** Estado previo del paso antes de guardarse; si ya era COMPLETED, se evita re-ejecutar. */
  previousStatus?: string | null;
}

export interface StepActionExecutionItem {
  type: string;
  rawType: string;
  status: 'executed' | 'skipped' | 'failed';
  reason?: string;
  error?: string;
}

export interface StepActionRunResult {
  skippedBecauseAlreadyCompleted: boolean;
  executedCount: number;
  failedCount: number;
  results: StepActionExecutionItem[];
}

const PRIORITY_TO_ALERT_SEVERITY: Record<string, string> = {
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  URGENT: 'CRITICAL',
  CRITICAL: 'CRITICAL',
};

/**
 * Ejecuta las acciones declaradas a nivel de paso (`step.actions`) cuando un paso
 * pasa a `COMPLETED`, de forma independiente a `logicRules` / incidentes.
 *
 * Cada acción se aísla en `try/catch` para que un fallo auxiliar nunca bloquee
 * el guardado del paso ni el avance del flujo.
 */
export class StepActionRunner {
  static async runStepActions(
    stepDef: StepActionDefinitionCarrier | null | undefined,
    ctx: StepActionRunContext
  ): Promise<StepActionRunResult> {
    const actions = normalizeActions(stepDef?.actions);
    if (actions.length === 0) {
      return {
        skippedBecauseAlreadyCompleted: false,
        executedCount: 0,
        failedCount: 0,
        results: [],
      };
    }

    if (ctx.previousStatus === 'COMPLETED') {
      return {
        skippedBecauseAlreadyCompleted: true,
        executedCount: 0,
        failedCount: 0,
        results: actions.map((action) => ({
          type: action.type,
          rawType: action.rawType,
          status: 'skipped',
          reason: 'already_completed',
        })),
      };
    }

    const results: StepActionExecutionItem[] = [];
    let executedCount = 0;
    let failedCount = 0;

    for (const action of actions) {
      try {
        const outcome = await this.executeSingleAction(action, ctx);
        results.push(outcome);
        if (outcome.status === 'executed') executedCount += 1;
        if (outcome.status === 'failed') failedCount += 1;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error(
          `[StepActionRunner] Error ejecutando acción "${action.rawType}" en paso ${ctx.stepId}:`,
          error
        );
        failedCount += 1;
        results.push({
          type: action.type,
          rawType: action.rawType,
          status: 'failed',
          error: errorMessage,
        });
      }
    }

    return {
      skippedBecauseAlreadyCompleted: false,
      executedCount,
      failedCount,
      results,
    };
  }

  private static async executeSingleAction(
    action: NormalizedAction,
    ctx: StepActionRunContext
  ): Promise<StepActionExecutionItem> {
    const stepLabel = ctx.stepTitle || ctx.stepId;

    switch (action.type) {
      case 'NOTIFY':
      case 'NOTIFY_RH':
      case 'NOTIFY_RH_ANONYMOUS': {
        const { EscalationService } = await import('./escalation-service');
        const isAnonymous = action.type === 'NOTIFY_RH_ANONYMOUS';
        const roles =
          action.target && action.target.length > 0
            ? action.target
            : action.type === 'NOTIFY'
              ? ['GERENTE']
              : ['ADMIN'];
        const channel = action.channel || 'whatsapp';
        const message = isAnonymous
          ? `🔒 Aviso anónimo (${stepLabel}): ${action.message || 'Paso completado'}`
          : action.message || `Paso completado: ${stepLabel}`;

        await EscalationService.notifyRoles(ctx.branchId, roles, message, channel);
        return { type: action.type, rawType: action.rawType, status: 'executed' };
      }

      case 'AUTO_REMINDER': {
        const { inngest } = await import('@/lib/inngest/client');
        const delaySeconds = Math.max(0, Math.round(action.delay ?? 30));
        const message = action.message || `Recordatorio del paso: ${stepLabel}`;
        const targetRoles =
          action.target && action.target.length > 0 ? action.target : ['GERENTE'];

        await inngest.send({
          name: 'workflow/reminder.requested',
          data: {
            instanceId: ctx.instanceId,
            branchId: ctx.branchId,
            stepId: ctx.stepId,
            delaySeconds,
            message,
            targetRoles,
            channel: action.channel || 'whatsapp',
            userId: ctx.userId,
          },
        });
        return { type: action.type, rawType: action.rawType, status: 'executed' };
      }

      case 'CREATE_MAINTENANCE_TICKET': {
        let companyId = ctx.companyId ?? null;
        if (!companyId) {
          const [branch] = await db
            .select({ companyId: branches.companyId })
            .from(branches)
            .where(eq(branches.id, ctx.branchId))
            .limit(1);
          companyId = branch?.companyId ?? null;
        }

        if (!companyId) {
          return {
            type: action.type,
            rawType: action.rawType,
            status: 'skipped',
            reason: 'missing_company_id',
          };
        }

        const severity =
          (action.priority ? PRIORITY_TO_ALERT_SEVERITY[action.priority] : undefined) ??
          'MEDIUM';
        const assignNote = action.assignTo ? `\nAsignado a: ${action.assignTo}` : '';
        const description =
          `${action.message || `Alerta generada al completar el paso "${stepLabel}".`}${assignNote}\n\n` +
          `Instancia: ${ctx.instanceId} · Paso: ${ctx.stepId}`;

        await db.insert(equipmentAlerts).values({
          companyId,
          branchId: ctx.branchId,
          equipmentId: action.equipmentId ?? null,
          alertType: 'EQUIPMENT_FAILURE',
          severity,
          title: `Mantenimiento: ${stepLabel}`,
          description,
          status: 'ACTIVE',
        });

        return { type: action.type, rawType: action.rawType, status: 'executed' };
      }

      case 'LOG_RETARD':
      case 'LOG_ABSENCE':
      case 'LOG_VIOLATION': {
        if (!ctx.userId) {
          return {
            type: action.type,
            rawType: action.rawType,
            status: 'skipped',
            reason: 'missing_user_id',
          };
        }

        const { AuditService } = await import('./audit-service');
        await AuditService.logEmployeeAction({
          userId: ctx.userId,
          action: 'CREATE',
          entityType: action.type,
          entityId: `${ctx.instanceId}:${ctx.stepId}`,
          newValue: {
            instanceId: ctx.instanceId,
            stepId: ctx.stepId,
            stepTitle: stepLabel,
            value: ctx.stepValue,
          },
          performedBy: 'system',
          reason: action.message || stepLabel,
        });

        return { type: action.type, rawType: action.rawType, status: 'executed' };
      }

      case 'SEND_HOME_PROTOCOL':
      case 'AUTO_REJECT': {
        const message = action.message || stepLabel;
        if (ctx.userId) {
          const { AuditService } = await import('./audit-service');
          await AuditService.logEmployeeAction({
            userId: ctx.userId,
            action: 'CREATE',
            entityType: action.type,
            entityId: `${ctx.instanceId}:${ctx.stepId}`,
            newValue: {
              instanceId: ctx.instanceId,
              stepId: ctx.stepId,
              message,
            },
            performedBy: 'system',
            reason: message,
          });
        }

        const { EscalationService } = await import('./escalation-service');
        const roles =
          action.target && action.target.length > 0
            ? action.target
            : action.type === 'SEND_HOME_PROTOCOL'
              ? ['GERENTE', 'ADMIN']
              : ['GERENTE'];
        await EscalationService.notifyRoles(
          ctx.branchId,
          roles,
          `${action.type === 'SEND_HOME_PROTOCOL' ? '🏠 Protocolo de envío a casa' : '⛔ Rechazo automático'} (${stepLabel}): ${message}`,
          action.channel || 'whatsapp'
        );

        return { type: action.type, rawType: action.rawType, status: 'executed' };
      }

      default:
        console.warn(
          `[StepActionRunner] Acción de paso "${action.rawType}" sin handler implementado (paso ${ctx.stepId}).`
        );
        return {
          type: action.type,
          rawType: action.rawType,
          status: 'skipped',
          reason: 'unsupported_step_action',
        };
    }
  }
}
