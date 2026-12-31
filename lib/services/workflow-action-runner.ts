// lib/services/workflow-action-runner.ts
import { db } from "@/lib/db";
import { 
  workflowInstances, 
  workflowInstanceSteps, 
  workflowTemplates, 
  users, 
  suppliers,
  purchaseOrders,
  purchaseOrderItems,
  incidents,
  branches,
  equipmentAlerts,
  aggregatorSettlements
} from "@/lib/db/schema";
import { eq, and, or, isNull, ilike, sql } from "drizzle-orm";
import { InventoryService } from "./inventory-service";
import { StockCountService } from "./stock-count-service";
import { SupplierClaimService } from "./supplier-claim-service";
import { NotificationDispatcher } from "./notification-dispatcher";
import { ExceptionService } from "./exception-service";
import { createAndReconcileAggregatorSettlement } from "./aggregator-settlement-service";
import { extractAggregatorSettlement } from "./aggregator-settlement-extraction";
import { normalizeTargetList } from "@/lib/workflows/action-normalizer";
import { formatCents } from "@/lib/utils";
import { v4 as uuidv4 } from "uuid";

export interface CompletionAction {
  type: string;
  condition?: string;
  message?: string;
  target?: string | string[];
  channel?: string;
  workflowId?: string;
  delay?: number;
  priority?: string;
  assignTo?: string;
  status?: string;
  validFor?: number;
  equipmentId?: string;
}

export interface CompletionConditionContext {
  incidents: Array<{ severity?: string | null; status?: string | null }>;
  steps: Array<{ stepId?: string; value?: unknown; definition?: unknown }>;
  instanceData?: Record<string, unknown>;
}

/**
 * Evalúa la condición declarada en una `CompletionAction` (`always`, `issues_found`,
 * `severity=CRITICAL`, `failed_critical`, `rejected`) antes de ejecutarla.
 */
export function evaluateCompletionActionCondition(
  condition: string | undefined | null,
  ctx: CompletionConditionContext
): boolean {
  if (!condition || !condition.trim()) return true;
  const normalized = condition.trim().toLowerCase();

  if (normalized === "always") return true;

  if (normalized === "issues_found" || normalized === "issues_detected") {
    return ctx.incidents.some(
      (inc) => (inc.status ?? "").toUpperCase() !== "RESOLVED"
    );
  }

  if (normalized === "failed_critical") {
    return ctx.incidents.some(
      (inc) => (inc.severity ?? "").toUpperCase() === "CRITICAL"
    );
  }

  if (normalized.startsWith("severity=")) {
    const expectedSeverity = normalized.slice("severity=".length).trim().toUpperCase();
    return ctx.incidents.some(
      (inc) => (inc.severity ?? "").toUpperCase() === expectedSeverity
    );
  }

  if (normalized === "rejected") {
    if (ctx.instanceData?.rejected === true || ctx.instanceData?.forceClaim === true) {
      return true;
    }
    return ctx.steps.some((step) => {
      const raw =
        typeof step.value === "string"
          ? step.value.replace(/"/g, "").trim().toLowerCase()
          : "";
      return raw === "rechazar" || raw === "rejected";
    });
  }

  return true;
}

export const SUPPORTED_COMPLETION_ACTION_TYPES = [
  "UPDATE_INVENTORY",
  "CREATE_CLAIM",
  "SEND_NOTIFICATION",
  "CREATE_REMEDIATION_PLAN",
  "RECONCILE_AGGREGATOR_SETTLEMENTS",
  "TRIGGER_NEXT_WORKFLOW",
  "CREATE_MAINTENANCE_TICKET",
  "CREATE_INCIDENT_RECORD",
  "UPDATE_BRANCH_STATUS",
  "UPDATE_EMPLOYEE_STATUS",
] as const;

const PRIORITY_TO_ALERT_SEVERITY: Record<string, string> = {
  LOW: "LOW",
  MEDIUM: "MEDIUM",
  HIGH: "HIGH",
  URGENT: "CRITICAL",
  CRITICAL: "CRITICAL",
};

/**
 * Localiza un paso por `config.role` en su definición (o respaldo por `stepId`
 * legado) para desacoplar las acciones de cierre de IDs fijos como `paso-8`.
 */
export function findStepByRoleOrId<
  T extends {
    stepId?: string;
    value?: unknown;
    config?: Record<string, unknown>;
    definition?: { config?: Record<string, unknown> } | null;
  },
>(steps: T[], role: string, fallbackStepId: string): T | undefined {
  const normalizedRole = role.trim().toLowerCase();
  const byRole = steps.find((step) => {
    const stepRole =
      step.definition?.config?.role ??
      step.config?.role;
    return typeof stepRole === "string" && stepRole.trim().toLowerCase() === normalizedRole;
  });
  if (byRole) return byRole;
  return steps.find((step) => step.stepId === fallbackStepId);
}

export class WorkflowActionRunner {
  /**
   * Acciones que escriben en BD dentro de la transacción `tx` de cierre.
   * El resto son efectos externos o sobre conexiones propias y deben ejecutarse
   * post-commit para no emitirse si la transacción de cierre hace rollback.
   */
  private static readonly TRANSACTIONAL_ACTION_TYPES = new Set(["UPDATE_INVENTORY"]);

  static async runCompletionActions(
    instanceId: string, userId: string,
    tx?: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ): Promise<(() => Promise<void>) | void> {
    try {
      console.log(`[WorkflowActionRunner] Starting completion actions for instance: ${instanceId}`);
      
      // 1. Fetch the workflow instance with its template
      const instance = await db.query.workflowInstances.findFirst({
        where: eq(workflowInstances.id, instanceId),
      });

      if (!instance) {
        console.error(`[WorkflowActionRunner] Instance not found: ${instanceId}`);
        return;
      }

      const template = await db.query.workflowTemplates.findFirst({
        where: eq(workflowTemplates.id, instance.workflowTemplateId),
      });

      if (!template) {
        console.error(`[WorkflowActionRunner] Template not found: ${instance.workflowTemplateId}`);
        return;
      }

      // Get steps and their values
      const steps = await db.query.workflowInstanceSteps.findMany({
        where: eq(workflowInstanceSteps.instanceId, instanceId),
      });

      // Parse completion actions from template or instance data
      let actions: CompletionAction[] = [];
      if (template.completionActions) {
        actions = typeof template.completionActions === "string"
          ? JSON.parse(template.completionActions)
          : (template.completionActions as CompletionAction[]);
      }

      const instanceData = (instance.data as Record<string, any>) || {};
      if (instanceData.completionActions) {
        actions = instanceData.completionActions;
      }

      if (!actions || actions.length === 0) {
        console.log(`[WorkflowActionRunner] No completion actions defined for instance ${instanceId}`);
        return;
      }

      console.log(`[WorkflowActionRunner] Found ${actions.length} completion action(s)`);

      const needsIncidentLookup = actions.some(
        (action) => Boolean(action.condition && action.condition.trim())
      );
      const instanceIncidents = needsIncidentLookup
        ? await db.query.incidents.findMany({
            where: eq(incidents.instanceId, instanceId),
          })
        : [];

      const deferredActions: CompletionAction[] = [];

      // Run each eligible action
      for (let i = 0; i < actions.length; i++) {
        const action = actions[i];
        try {
          const shouldRun = evaluateCompletionActionCondition(action.condition, {
            incidents: instanceIncidents,
            steps,
            instanceData,
          });
          if (!shouldRun) {
            console.log(
              `[WorkflowActionRunner] Skipping action ${action.type}: condition "${action.condition}" not met`
            );
            continue;
          }

          // Cuando estamos dentro de `tx`, diferir efectos no transaccionales
          // para ejecutarlos sólo después del commit de COMPLETED.
          if (tx && !this.TRANSACTIONAL_ACTION_TYPES.has(action.type)) {
            deferredActions.push(action);
            continue;
          }

          // Aislar acciones sobre `tx` con SAVEPOINT para que un fallo SQL
          // nunca deje la transacción externa en estado abortado (25P02).
          const useSavepoint = Boolean(tx && typeof tx.execute === "function");
          const savepointName = `workflow_action_${i}`;
          if (useSavepoint) {
            await tx!.execute(sql.raw(`SAVEPOINT ${savepointName}`));
          }
          try {
            await this.executeAction(action, instance, steps, userId, tx);
            if (useSavepoint) {
              await tx!.execute(sql.raw(`RELEASE SAVEPOINT ${savepointName}`));
            }
          } catch (actionError) {
            if (useSavepoint) {
              try {
                await tx!.execute(sql.raw(`ROLLBACK TO SAVEPOINT ${savepointName}`));
                await tx!.execute(sql.raw(`RELEASE SAVEPOINT ${savepointName}`));
              } catch (rollbackErr) {
                console.error(`[WorkflowActionRunner] Savepoint rollback failed (${savepointName}):`, rollbackErr);
              }
            }
            console.error(`[WorkflowActionRunner] Error executing action ${action.type}:`, actionError);
          }
        } catch (actionError) {
          console.error(`[WorkflowActionRunner] Error executing action ${action.type}:`, actionError);
        }
      }

      if (deferredActions.length > 0) {
        return async () => {
          for (const action of deferredActions) {
            try {
              await this.executeAction(action, instance, steps, userId);
            } catch (actionError) {
              console.error(`[WorkflowActionRunner] Error executing post-commit action ${action.type}:`, actionError);
            }
          }
        };
      }
    } catch (error) {
      console.error("[WorkflowActionRunner] Error running completion actions:", error);
    }
  }

  private static async executeAction(
    action: CompletionAction,
    instance: any,
    steps: any[],
    userId: string,
    tx?: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ): Promise<void> {
    console.log(`[WorkflowActionRunner] Executing action: ${action.type}`);
    
    switch (action.type) {
      case "UPDATE_INVENTORY":
        await this.handleUpdateInventory(instance, steps, userId, tx);
        break;
        
      case "CREATE_CLAIM":
        await this.handleCreateClaim(instance, steps, userId);
        break;
        
      case "SEND_NOTIFICATION":
        await this.handleSendNotification(action, instance, userId);
        break;

      case "CREATE_REMEDIATION_PLAN":
        await this.handleCreateRemediationPlan(action, instance, steps, userId);
        break;

      case "RECONCILE_AGGREGATOR_SETTLEMENTS":
        await this.handleReconcileAggregatorSettlements(instance, steps, userId);
        break;

      case "TRIGGER_NEXT_WORKFLOW":
        await this.handleTriggerNextWorkflow(action, instance, userId);
        break;

      case "CREATE_MAINTENANCE_TICKET":
        await this.handleCreateMaintenanceTicket(action, instance, userId);
        break;

      case "CREATE_INCIDENT_RECORD":
        await this.handleCreateIncidentRecord(action, instance, userId);
        break;

      case "UPDATE_BRANCH_STATUS":
        await this.handleUpdateBranchStatus(action, instance, userId);
        break;

      case "UPDATE_EMPLOYEE_STATUS":
        await this.handleUpdateEmployeeStatus(action, instance, userId);
        break;

      default:
        console.warn(`[WorkflowActionRunner] Unsupported action type: ${action.type}`);
    }
  }

  private static async resolveCompanyId(instance: any, userId: string): Promise<string> {
    const instanceData = (instance.data as Record<string, any>) || {};
    if (typeof instanceData.companyId === "string" && instanceData.companyId) {
      return instanceData.companyId;
    }
    if (userId) {
      const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
      if (user?.companyId) return user.companyId;
    }
    if (instance.branchId) {
      const branch = await db.query.branches.findFirst({
        where: eq(branches.id, instance.branchId),
      });
      if (branch?.companyId) return branch.companyId;
    }
    return "";
  }

  private static async handleTriggerNextWorkflow(
    action: CompletionAction,
    instance: any,
    userId: string
  ): Promise<void> {
    const targetWorkflowId = action.workflowId?.trim();
    if (!targetWorkflowId) {
      console.warn("[WorkflowActionRunner] TRIGGER_NEXT_WORKFLOW omitido: falta workflowId");
      return;
    }

    if (targetWorkflowId === instance.workflowTemplateId) {
      console.warn(
        `[WorkflowActionRunner] TRIGGER_NEXT_WORKFLOW rechazado para prevenir bucle infinito (workflowId=${targetWorkflowId})`
      );
      return;
    }

    const companyId = await this.resolveCompanyId(instance, userId);
    if (!companyId || !instance.branchId) {
      console.warn(
        `[WorkflowActionRunner] TRIGGER_NEXT_WORKFLOW omitido: falta companyId/branchId en instancia ${instance.id}`
      );
      return;
    }

    const delaySeconds = Math.max(0, Math.round(Number(action.delay ?? 0) || 0));
    const assigneeId = instance.assigneeId || userId || null;

    if (delaySeconds > 0) {
      const { inngest } = await import("@/lib/inngest/client");
      await inngest.send({
        name: "workflow/next.triggered",
        data: {
          templateId: targetWorkflowId,
          branchId: instance.branchId,
          companyId,
          assigneeId,
          delaySeconds,
          sourceInstanceId: instance.id,
        },
      });
      console.log(
        `[WorkflowActionRunner] TRIGGER_NEXT_WORKFLOW agendado en Inngest (${targetWorkflowId}, delay=${delaySeconds}s)`
      );
      return;
    }

    const { WorkflowExecutionService } = await import("./workflow-execution-service");
    await WorkflowExecutionService.createExecution(
      targetWorkflowId,
      instance.branchId,
      assigneeId,
      null,
      undefined,
      companyId
    );
    console.log(
      `[WorkflowActionRunner] TRIGGER_NEXT_WORKFLOW creado inmediatamente (${targetWorkflowId})`
    );
  }

  private static async handleCreateMaintenanceTicket(
    action: CompletionAction,
    instance: any,
    userId: string
  ): Promise<void> {
    const companyId = await this.resolveCompanyId(instance, userId);
    if (!companyId || !instance.branchId) {
      console.warn(
        `[WorkflowActionRunner] CREATE_MAINTENANCE_TICKET omitido: falta companyId/branchId en instancia ${instance.id}`
      );
      return;
    }

    const severity =
      (action.priority ? PRIORITY_TO_ALERT_SEVERITY[action.priority.toUpperCase()] : undefined) ??
      "MEDIUM";
    const assignNote = action.assignTo ? `\nAsignado a: ${action.assignTo}` : "";

    await db.insert(equipmentAlerts).values({
      companyId,
      branchId: instance.branchId,
      equipmentId: action.equipmentId ?? null,
      alertType: "EQUIPMENT_FAILURE",
      severity,
      title: `Ticket de mantenimiento (${instance.workflowTemplateId})`,
      description:
        `${action.message || "Ticket de mantenimiento generado al cerrar flujo."}${assignNote}\n\n` +
        `Instancia: ${instance.id}`,
      status: "ACTIVE",
    });
  }

  private static async handleCreateIncidentRecord(
    action: CompletionAction,
    instance: any,
    userId: string
  ): Promise<void> {
    const companyId = await this.resolveCompanyId(instance, userId);
    if (!companyId || !instance.branchId) {
      console.warn(
        `[WorkflowActionRunner] CREATE_INCIDENT_RECORD omitido: falta companyId/branchId en instancia ${instance.id}`
      );
      return;
    }

    const severityMap: Record<string, "CRITICAL" | "HIGH" | "WARNING"> = {
      URGENT: "CRITICAL",
      CRITICAL: "CRITICAL",
      HIGH: "HIGH",
      MEDIUM: "WARNING",
      LOW: "WARNING",
    };
    const severity =
      (action.priority ? severityMap[action.priority.toUpperCase()] : undefined) ?? "WARNING";

    await db.insert(incidents).values({
      instanceId: instance.id,
      stepId: "completion_action",
      branchId: instance.branchId,
      sourcePlaybookId: instance.workflowTemplateId || null,
      severity,
      status: "DETECTED",
      title: action.message || `Registro formal de incidente (${instance.workflowTemplateId})`,
      description:
        action.message ||
        `Incidente registrado automáticamente al completar el flujo ${instance.id}.`,
      detectedBy: userId || instance.assigneeId || null,
      metadata: {
        source: "completion_action",
        companyId,
        workflowTemplateId: instance.workflowTemplateId,
      },
    });
  }

  private static async handleUpdateBranchStatus(
    action: CompletionAction,
    instance: any,
    userId: string
  ): Promise<void> {
    const companyId = await this.resolveCompanyId(instance, userId);
    if (!companyId || !instance.branchId) {
      console.warn(
        `[WorkflowActionRunner] UPDATE_BRANCH_STATUS omitido: falta companyId/branchId en instancia ${instance.id}`
      );
      return;
    }

    const status = (action.status || "OPEN").trim().toUpperCase();
    const updatedAt = new Date().toISOString();
    const instanceData = (instance.data as Record<string, unknown>) || {};

    await db
      .update(workflowInstances)
      .set({
        data: {
          ...instanceData,
          branchOperationalStatus: {
            status,
            branchId: instance.branchId,
            companyId,
            updatedAt,
            updatedBy: userId || instance.assigneeId || "system",
          },
        },
        updatedAt: new Date(),
      })
      .where(eq(workflowInstances.id, instance.id));

    const actorId = userId || instance.assigneeId;
    if (actorId) {
      const { AuditService } = await import("./audit-service");
      await AuditService.logEmployeeAction({
        userId: actorId,
        action: "UPDATE",
        entityType: "BRANCH_STATUS",
        entityId: instance.branchId,
        newValue: { status, instanceId: instance.id, companyId, updatedAt },
        performedBy: actorId,
        reason: action.message || `Estatus operativo de sucursal actualizado a ${status}`,
      });
    }
  }

  private static async handleUpdateEmployeeStatus(
    action: CompletionAction,
    instance: any,
    userId: string
  ): Promise<void> {
    const targetEmployeeId = instance.assigneeId || userId;
    if (!targetEmployeeId) {
      console.warn(
        `[WorkflowActionRunner] UPDATE_EMPLOYEE_STATUS omitido: sin empleado asociado en instancia ${instance.id}`
      );
      return;
    }

    const companyId = await this.resolveCompanyId(instance, userId);
    const status = (action.status || "VERIFIED").trim().toUpperCase();
    const validForMinutes = Math.max(0, Math.round(Number(action.validFor ?? 480) || 0));
    const verifiedAt = new Date();
    const expiresAt =
      validForMinutes > 0
        ? new Date(verifiedAt.getTime() + validForMinutes * 60_000).toISOString()
        : null;

    const { AuditService } = await import("./audit-service");
    await AuditService.logEmployeeAction({
      userId: targetEmployeeId,
      action: "UPDATE",
      entityType: "EMPLOYEE_STATUS",
      entityId: instance.id,
      newValue: {
        status,
        validForMinutes,
        verifiedAt: verifiedAt.toISOString(),
        expiresAt,
        branchId: instance.branchId,
        companyId,
      },
      performedBy: userId || "system",
      reason: action.message || `Estatus del colaborador actualizado a ${status}`,
    });
  }

  private static async handleCreateRemediationPlan(
    action: CompletionAction,
    instance: any,
    steps: any[],
    userId: string
  ): Promise<void> {
    try {
      console.log(`[WorkflowActionRunner] Triggering CREATE_REMEDIATION_PLAN completion action`);

      // Check if there are critical incident findings for this instance
      const matchedIncidents = await db.query.incidents.findMany({
        where: eq(incidents.instanceId, instance.id),
      });

      const hasCriticalIncidents = matchedIncidents.some(i => i.severity === 'CRITICAL');

      if (action.condition === "failed_critical" && !hasCriticalIncidents) {
        console.log(`[WorkflowActionRunner] Skipping remediation plan: no critical incidents found`);
        return;
      }

      const { NOM035Service } = await import('./compliance/nom035-service');
      await NOM035Service.createActionPlanFromWorkflow(
        instance.id,
        'completion-action',
        action.message || 'Hallazgo crítico en cierre de workflow',
        userId
      );
    } catch (error) {
      console.error("[WorkflowActionRunner] Error creating completion action remediation plan:", error);
    }
  }

  /**
   * Fase 4 — conciliación semanal de plataformas.
   *
   * La acción de cierre del workflow "Conciliación Semanal de Plataformas"
   * registra la liquidación capturada, la compara contra los cortes del periodo
   * (vía `createAndReconcileAggregatorSettlement`, que suma el canal correcto) y
   * abre una excepción canónica cuando el depósito no cuadra.
   */
  private static async handleReconcileAggregatorSettlements(
    instance: any,
    steps: any[],
    userId: string,
  ): Promise<void> {
    try {
      const extraida = extractAggregatorSettlement(
        (steps ?? []).map((s) => ({ stepId: s.stepId, value: s.value })),
      );
      if (!extraida) {
        console.warn(
          "[WorkflowActionRunner] Conciliación: faltan canal o periodo; no se registra liquidación.",
        );
        return;
      }

      const branch = await db.query.branches.findFirst({
        where: eq(branches.id, instance.branchId),
      });
      if (!branch) {
        console.warn(
          `[WorkflowActionRunner] Conciliación: sucursal ${instance.branchId} no encontrada.`,
        );
        return;
      }

      // Idempotencia: una liquidación por (sucursal, canal, periodo). Reejecutar
      // el workflow no debe crear una segunda verdad para la misma semana.
      const existente = await db.query.aggregatorSettlements.findFirst({
        where: and(
          eq(aggregatorSettlements.companyId, branch.companyId),
          eq(aggregatorSettlements.branchId, instance.branchId),
          eq(aggregatorSettlements.channel, extraida.channel),
          eq(aggregatorSettlements.periodStart, extraida.periodStart),
          eq(aggregatorSettlements.periodEnd, extraida.periodEnd),
        ),
      });
      if (existente) {
        console.log(
          `[WorkflowActionRunner] Conciliación: ya existe la liquidación ${existente.id} para ${extraida.channel}; se omite.`,
        );
        return;
      }

      const settlement = await createAndReconcileAggregatorSettlement({
        companyId: branch.companyId,
        branchId: instance.branchId,
        channel: extraida.channel,
        periodStart: extraida.periodStart,
        periodEnd: extraida.periodEnd,
        grossSalesCents: extraida.grossSalesCents,
        commissionCents: extraida.commissionCents,
        netDepositedCents: extraida.netDepositedCents,
        notes: extraida.notes,
      });

      if (settlement.status === "RECONCILED") {
        console.log(
          `[WorkflowActionRunner] Conciliación de ${extraida.channel} cuadrada (${formatCents(settlement.posSalesCents)}).`,
        );
        return;
      }

      const faltante = settlement.varianceCents < 0;
      await ExceptionService.raise({
        companyId: branch.companyId,
        branchId: instance.branchId,
        domain: "finanzas",
        qsrCategory: "DINERO",
        severity: "high",
        subjectType: "aggregator_settlement",
        subjectId: settlement.id,
        reason:
          `Liquidación de ${extraida.channel} no cuadra con el corte: ` +
          `${faltante ? "faltan" : "sobran"} ${formatCents(Math.abs(settlement.varianceCents))} ` +
          `(Pulso registró ${formatCents(settlement.posSalesCents)}, la plataforma pagará ` +
          `${formatCents(settlement.netDepositedCents + settlement.commissionCents)}).`,
        actorId: userId,
        actionMeta: {
          type: "RESOLVE_ALERT",
          label: "Revisar conciliación de plataformas",
          url: "/dashboard/finance/commissions",
        },
        metadata: {
          title: `Discrepancia en liquidación de ${extraida.channel}`,
          channel: extraida.channel,
          periodStart: extraida.periodStart,
          periodEnd: extraida.periodEnd,
          posSalesCents: settlement.posSalesCents,
          grossSalesCents: settlement.grossSalesCents,
          commissionCents: settlement.commissionCents,
          netDepositedCents: settlement.netDepositedCents,
          varianceCents: settlement.varianceCents,
          evidenceUrls: extraida.evidenceUrls,
          impact:
            "El depósito de la plataforma no coincide con la venta registrada en los cortes del periodo.",
        },
      });
    } catch (error) {
      console.error(
        "[WorkflowActionRunner] Error en la conciliación de plataformas:",
        error,
      );
    }
  }

  private static async handleUpdateInventory(
    instance: any, steps: any[], userId: string,
    tx?: Parameters<Parameters<typeof db.transaction>[0]>[0],
  ): Promise<void> {
    const instanceData = (instance.data as Record<string, any>) || {};
    const templateId = instance.workflowTemplateId;

    // A. STOCK COUNT TEMPLATE
    if (templateId === "tpl-conteo-inventario-v1" || instanceData.productCount !== undefined) {
      console.log(`[WorkflowActionRunner] Triggering Stock Count complete flow`);
      // For stock counts, we trigger variance calculations. StockCountService will set status to PENDING approval.
      await StockCountService.completeStockCount(instance.id, userId, tx);
      return;
    }

    // B. RECEIVING / MERCHANDISE RECEPTION TEMPLATE
    if (templateId === "tpl-recepcion-mercancia-v2" || templateId.includes("recepcion")) {
      console.log(`[WorkflowActionRunner] Processing Merchandise Reception workflow execution`);

      // Parse fields from steps (prefer config.role, fallback to legacy stepId)
      const decisionStep = findStepByRoleOrId(steps, "decision", "paso-8");
      const decisionValue = decisionStep?.value ? String(decisionStep.value).replace(/"/g, "") : "Aceptar";
      const isRejected = decisionValue === "Rechazar";

      const tempStep = findStepByRoleOrId(steps, "temperature", "paso-3");
      const temperature = tempStep?.value ? Number(String(tempStep.value).replace(/"/g, "")) : undefined;

      const notesStep = findStepByRoleOrId(steps, "notes", "paso-10");
      const notes = notesStep?.value ? String(notesStep.value).replace(/"/g, "") : "Recepción mediante Workflow";

      const supplierNameStep = findStepByRoleOrId(steps, "supplier", "paso-1");
      const supplierName = supplierNameStep?.value ? String(supplierNameStep.value).replace(/"/g, "") : null;

      // Find supplier by name if possible
      let supplierId = instanceData.supplierId || null;
      if (!supplierId && supplierName) {
        const foundSupplier = await db.query.suppliers.findFirst({
          where: ilike(suppliers.name, `%${supplierName}%`),
        });
        if (foundSupplier) {
          supplierId = foundSupplier.id;
        }
      }

      const purchaseOrderId = instanceData.purchaseOrderId || null;

      // If we don't have a linked Purchase Order, check if there's any dynamic item list
      let itemsToReceive = instanceData.items || [];

      // If no PO and no items list, fetch items from a linked PO or log error
      if (!purchaseOrderId && itemsToReceive.length === 0) {
        console.warn(`[WorkflowActionRunner] Cannot update inventory: No purchaseOrderId or items specified in instance data`);
        return;
      }

      // If PO exists, load its items if none are provided
      if (purchaseOrderId && itemsToReceive.length === 0) {
        const poItems = await db.select().from(purchaseOrderItems).where(eq(purchaseOrderItems.poId, purchaseOrderId));
        itemsToReceive = poItems.map(item => ({
          itemId: item.itemId,
          quantity: Number(item.orderedQuantity) - Number(item.receivedQuantity || 0),
          unitCost: item.unitCost ? item.unitCost / 100 : undefined,
        }));
      }

      console.log(`[WorkflowActionRunner] Receiving ${itemsToReceive.length} items`);

      // Ensure open period
      const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
      const companyId = user?.companyId || instanceData.companyId || "";
      const branchId = instance.branchId;

      await InventoryService.ensureOpenPeriod(companyId, branchId);

      // Process each item
      for (const item of itemsToReceive) {
        if (item.quantity <= 0) continue;

        // If overall workflow rejected, or temperature > 4°C, quarantine the batch
        const isQuarantined = isRejected || (temperature !== undefined && temperature > 4);

        // Convert cost to cents
        const unitCostCents = item.unitCost ? Math.round(item.unitCost * 100) : null;

        // Create batch + RECEIVING movement in one transaction; el movimiento es
        // el único dueño del incremento (evita el doble saldo de recepción).
        await InventoryService.createReceivingBatch({
          itemId: item.itemId,
          branchId,
          initialQuantity: item.quantity,
          lotNumber: item.batchNumber || `SC-WF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          expirationDate: item.expirationDate ? new Date(item.expirationDate) : undefined,
          supplierId,
          unitCost: unitCostCents,
          status: isQuarantined ? "QUARANTINED" : "AVAILABLE",
          supplierBatchInfo: {
            receivedBy: userId,
            receivedAt: new Date().toISOString(),
            notes: `Recibido vía Workflow: ${instance.id}. ${notes}`,
            temperature,
          }
        }, {
          branchId,
          itemId: item.itemId,
          type: "RECEIVING",
          quantityChange: item.quantity,
          reason: notes,
          performedBy: userId,
          referenceId: instance.id,
        });

        // Update PO received quantity
        if (purchaseOrderId) {
          const { PurchaseOrderService } = await import("./purchase-order-service");
          await PurchaseOrderService.recordReceivedQuantity(
            purchaseOrderId,
            item.itemId,
            item.quantity,
            userId
          );
        }

        // Trigger incident if high temperature
        if (temperature !== undefined && temperature > 4) {
          const itemDetails = await InventoryService.getItem(item.itemId);
          await db.insert(incidents).values({
            instanceId: uuidv4(),
            stepId: `WF_RECEIVING_QA_${item.itemId}`,
            branchId,
            severity: "WARNING",
            status: "DETECTED",
            title: `Rechazo de Calidad (Workflow): ${itemDetails?.name || 'Insumo'} por Alta Temperatura`,
            description: `El producto fue recibido con temperatura de ${temperature}°C en el workflow ${instance.id}. Lote en cuarentena.`,
            detectedBy: userId,
            metadata: {
              itemId: item.itemId,
              recordedTemperature: temperature,
              supplierId,
            }
          });
        }
      }

      console.log(`[WorkflowActionRunner] Inventory receiving from workflow execution complete`);
    }
  }

  private static async handleCreateClaim(instance: any, steps: any[], userId: string): Promise<void> {
    const instanceData = (instance.data as Record<string, any>) || {};
    
    // Parse fields from steps (prefer config.role, fallback to legacy stepId)
    const decisionStep = findStepByRoleOrId(steps, "decision", "paso-8");
    const decisionValue = decisionStep?.value ? String(decisionStep.value).replace(/"/g, "") : null;

    // Only create claim if decision was "Rechazar" or if explicitly required
    if (decisionValue === "Rechazar" || instanceData.forceClaim === true) {
      console.log(`[WorkflowActionRunner] Decision was 'Rechazar'. Creating Supplier Claim...`);

      const supplierNameStep = findStepByRoleOrId(steps, "supplier", "paso-1");
      const supplierName = supplierNameStep?.value ? String(supplierNameStep.value).replace(/"/g, "") : null;

      let supplierId = instanceData.supplierId || null;
      if (!supplierId && supplierName) {
        const foundSupplier = await db.query.suppliers.findFirst({
          where: ilike(suppliers.name, `%${supplierName}%`),
        });
        if (foundSupplier) {
          supplierId = foundSupplier.id;
        }
      }

      if (!supplierId) {
        console.warn(`[WorkflowActionRunner] Supplier not found, skipping claim creation`);
        return;
      }

      const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
      const companyId = user?.companyId || instanceData.companyId || "";
      const branchId = instance.branchId;

      await SupplierClaimService.createClaim({
        companyId,
        branchId,
        supplierId,
        type: "QUALITY",
        description: `Reclamo generado automáticamente por rechazo en el flujo de inspección de calidad/recepción ${instance.id}.`,
        notes: `Generado a partir del workflow ${instance.id} por el usuario ${userId}`,
      });

      console.log(`[WorkflowActionRunner] Supplier Claim created successfully`);
    }
  }

  private static async handleSendNotification(
    action: CompletionAction,
    instance: any,
    userId: string
  ): Promise<void> {
    const instanceData = (instance.data as Record<string, any>) || {};
    const user = userId
      ? await db.query.users.findFirst({ where: eq(users.id, userId) })
      : null;
    const branchId = instance.branchId;

    let companyId = user?.companyId || instanceData.companyId || "";
    if (!companyId && branchId) {
      const branch = await db.query.branches.findFirst({
        where: eq(branches.id, branchId),
      });
      companyId = branch?.companyId || "";
    }

    if (!companyId) return;

    // Aceptar `target` tanto como `string[]` (Builder UI) como `string` separado por comas
    const normalizedTargets = normalizeTargetList(action.target);
    const targetRoles =
      normalizedTargets && normalizedTargets.length > 0
        ? normalizedTargets.map((r) => r.toUpperCase())
        : ["GERENTE"];

    // Incluir roles corporativos sin sucursal asignada (ADMIN/OWNER con branchId IS NULL)
    const targetUsers = await db.query.users.findMany({
      where: and(
        eq(users.companyId, companyId),
        or(eq(users.branchId, branchId), isNull(users.branchId)),
        isNull(users.deletedAt)
      ),
    });

    const filteredUsers = targetUsers.filter(
      (u) => u.role && targetRoles.includes(u.role.toUpperCase())
    );

    if (filteredUsers.length === 0) {
      console.log(`[WorkflowActionRunner] No target users found with roles: ${targetRoles.join(", ")}`);
      return;
    }

    const title = `Flujo Completado: ${instance.id}`;
    const message = action.message || `El flujo de trabajo ha sido completado por ${user?.name || "un usuario"}.`;
    const explicitChannel = action.channel?.trim().toLowerCase();
    const resolvedChannel: "whatsapp" | "email" | "in-app" | null =
      explicitChannel === "whatsapp"
        ? "whatsapp"
        : explicitChannel === "email"
          ? "email"
          : explicitChannel === "in-app" || explicitChannel === "in_app"
            ? "in-app"
            : null;

    console.log(
      `[WorkflowActionRunner] Sending completion notifications to ${filteredUsers.length} users` +
      (resolvedChannel ? ` via ${resolvedChannel}` : "")
    );

    for (const targetUser of filteredUsers) {
      const payload = {
        userId: targetUser.id,
        title,
        message,
        type: "info" as const,
        eventType: "workflow_assignment" as const,
        metadata: {
          workflowName: instance.id,
          userName: targetUser.name,
          dueDate: new Date().toLocaleDateString("es-MX", {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          }),
        },
      };

      if (resolvedChannel) {
        await NotificationDispatcher.deliverChannel(
          resolvedChannel,
          payload,
          {
            id: "workflow_completion_direct",
            name: "Notificación de Cierre de Flujo",
            eventType: "workflow_assignment",
            channels: [resolvedChannel],
            whatsappTemplate: message,
            emailSubject: title,
            emailBody: `<p>${message.replace(/\n/g, "<br/>")}</p>`,
            inAppTitle: title,
            inAppMessage: message,
          },
          {
            id: targetUser.id,
            name: targetUser.name ?? null,
            email: targetUser.email,
            phone: targetUser.phone ?? null,
            whatsappPhone: targetUser.whatsappPhone ?? targetUser.phone ?? null,
            role: targetUser.role ?? null,
            companyId: targetUser.companyId ?? companyId,
            branchId: targetUser.branchId ?? null,
          }
        );
      } else {
        await NotificationDispatcher.sendNotification(payload);
      }
    }
  }
}
