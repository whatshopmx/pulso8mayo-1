import { db } from "@/lib/db";
import { workflowInstances, workflowInstanceSteps, workflowTemplates, workflowCompletionOutbox, users, companies, branches } from "@/lib/db/schema";
import { WorkflowStep } from "@/lib/types/workflow";
import { eq, and, sql, inArray } from "drizzle-orm";
import { STOCK_COUNT_TEMPLATE_NAME, DEFAULT_CATEGORIES } from "./stock-count-service";
import { hasDynamicSteps, resolveDynamicSteps } from "@/lib/workflows/dynamic-steps";
import { templateLibrary } from "@/templates";
import { ApiError, isApiError } from "@/lib/api/error";
import { normalizeStockCount } from "@/lib/workflows/stock-count-grid";
import type { Role } from "@/lib/permissions";
import {
    assertExecutionInScope,
    type ExecutionActor,
} from "@/lib/workflows/execution-access";
import { hayExcepcionVigente } from "@/lib/security/policy-overrides";
import {
    validarContratoDePaso,
    WorkflowStepContractError,
    type WorkflowStepContractErrorCode,
} from "@/lib/workflows/step-contract-policy";

export { WorkflowStepContractError, type WorkflowStepContractErrorCode };

export type WorkflowReviewErrorCode =
    | "NOT_FOUND"
    | "FORBIDDEN"
    | "NOT_REVIEWABLE"
    | "ALREADY_REVIEWED"
    | "COMMENT_REQUIRED";

/** Error de revisión con mensaje ya redactado en español para el usuario. */
export class WorkflowReviewError extends Error {
    constructor(public code: WorkflowReviewErrorCode, message: string) {
        super(message);
        this.name = "WorkflowReviewError";
    }
}

/**
 * Contexto de una escritura de paso. Explícito porque las dos entradas reales
 * autorizan de forma distinta y la diferencia es fácil de perder (H02).
 *
 * - `session`: alguien con sesión. El servicio verifica el alcance de la
 *   instancia antes de tocar el paso —empresa, sucursal y relación con el
 *   ejecutor—, así que ningún punto de entrada puede editar por id solamente.
 * - `link`: un enlace inteligente o público ya validado por
 *   `SmartLinkService`. No se repite la verificación porque el contexto es el
 *   token, no la sesión, pero tampoco es un bypass silencioso: quien lo usa tiene
 *   que decirlo en la llamada.
 *
 * `performedBy` va en el contexto y no como `userId` suelto porque en un enlace
 * no hay usuario: se guarda un identificador sintético (`smart_link:xxxxxxxx`) y
 * eso es lo que queda en `completedBy`. Nombrarlo `userId` hacía creer que había
 * una persona detrás.
 */
export type StepUpdateContext =
    | { kind: "session"; actor: ExecutionActor; performedBy: string }
    | { kind: "link"; performedBy: string };

/**
 * Resultado del recálculo de progreso de una instancia.
 *
 * - `completed`: esta llamada confirmó COMPLETED y su intención de publicación
 *   en el outbox. El procesamiento de extractores se consulta por separado.
 * - `alreadyCompleted`: la instancia ya era COMPLETED; no se volvieron a
 *   ejecutar efectos secundarios (respuesta idempotente ante duplicados o
 *   concurrentes).
 * - `blocked`: incidente sin resolver; la instancia quedó BLOCKED, no COMPLETED.
 * - `notFound`: la instancia no existe.
 * - `score`: puntuación de cumplimiento calculada.
 */
export type CheckProgressResult = {
    completed: boolean;
    alreadyCompleted: boolean;
    blocked: boolean;
    notFound: boolean;
    score: number;
};

export class WorkflowExecutionService {

    /**
     * ¿El revisor tiene relación con el trabajo que va a aprobar?
     *
     * Dos señales, y basta con una:
     *
     * 1. Es el responsable de la ejecución. Asignarse el trabajo y después
     *    certificarlo es la forma más común de auto-revisión.
     * 2. Registró al menos un paso. Un `SUPERVISOR` que ejecutó la operación de
     *    la tarde y la aprueba mañana está haciendo lo mismo, aunque la
     *    instancia no lleve su nombre como responsable.
     *
     * Se consulta un solo paso porque la pregunta es "¿participó?", no
     * "cuántos": el primer `findFirst` que encuentra ya responde que sí.
     */
    private static async reviewerTrabajoEn(
        instance: { id: string; assigneeId: string | null },
        reviewerId: string
    ): Promise<boolean> {
        if (instance.assigneeId === reviewerId) return true;

        const paso = await db.query.workflowInstanceSteps.findFirst({
            where: and(
                eq(workflowInstanceSteps.instanceId, instance.id),
                eq(workflowInstanceSteps.completedBy, reviewerId)
            ),
            columns: { id: true },
        });

        return Boolean(paso);
    }

    static async createExecution(templateId: string, branchId: string, assigneeId: string | null = null, sessionId: string | null = null, categoryValue?: string, companyId?: string, dynamicCtx?: { purchaseId?: string }) {
        // 1. Get Template
        //
        // Cuando la ruta pasa `companyId`, la plantilla se busca **dentro** de
        // esa empresa. Antes el filtro era sólo por id: quien llegara con un id
        // de plantilla ajena arrancaba una ejecución de otro tenant, y la ruta
        // que debería impedirlo tenía un `// TODO: Check permissions`.
        //
        // El parámetro es opcional a propósito: los caminos internos (jobs de
        // Inngest) no tienen sesión y filtran por su propia cuenta. Quien tenga
        // empresa, la pasa.
        const template = await db.query.workflowTemplates.findFirst({
            where: companyId
                ? and(
                    eq(workflowTemplates.id, templateId),
                    eq(workflowTemplates.companyId, companyId),
                )
                : eq(workflowTemplates.id, templateId),
        });

        if (!template) {
            throw new Error("Workflow template not found");
        }

        let steps = (typeof template.steps === 'string' ? JSON.parse(template.steps) : template.steps) as WorkflowStep[];

        // 2. If Stock Count template, generate dynamic product steps
        if (template.name === STOCK_COUNT_TEMPLATE_NAME || template.name === "📊 Conteo de Inventario") {
            const category = categoryValue || DEFAULT_CATEGORIES[0].value;
            const { StockCountService } = await import("./stock-count-service");
            const cid = companyId || (await db.query.users.findFirst({ where: eq(users.id, assigneeId || "") }))?.companyId || "";
            const products = await StockCountService.getProductsWithStock(cid, branchId, category, false);
            const templateSteps = steps;
            steps = StockCountService.generateStockCountSteps(templateSteps, products, category);
        }

        // 2b. Expandir pasos dinámicos genéricos (metadata.dynamicSource).
        // Aditivo: no-op para el conteo de inventario, cuyos pasos ya vienen
        // resueltos por la rama de arriba y no declaran dynamicSource.
        if (hasDynamicSteps(steps)) {
            const cid = companyId
                || template.companyId
                || (await db.query.users.findFirst({ where: eq(users.id, assigneeId || "") }))?.companyId
                || "";
            // A12: el resolver ya no recibe `branchId`. Ni `inventory_items` ni
            // `recipes` tienen sucursal —son de la compañía—, así que el campo
            // nunca se usó: sugería un scoping por sucursal que no existe.
            steps = await resolveDynamicSteps(steps, { companyId: cid, purchaseId: dynamicCtx?.purchaseId });
        }

        const countSteps = steps.filter(s => s.type === 'STOCK_COUNT');
        if (countSteps.length) {
            const { StockCountService } = await import('./stock-count-service');
            steps = await StockCountService.resolveCountSteps(steps, companyId || template.companyId || '', branchId);
        }

        const instanceValues = {
            workflowTemplateId: template.id,
            branchId: branchId,
            assigneeId: assigneeId,
            sessionId: sessionId,
            status: 'PENDING',
            currentStepId: steps.length > 0 ? steps[0].id : null,
            score: 0,
            // Contexto de lanzamiento que los extractores necesitan al completar:
            // p.ej. la recepción v3 necesita saber contra qué OC registró.
            ...(dynamicCtx?.purchaseId ? { data: { purchaseId: dynamicCtx.purchaseId } } : {}),
            ...(countSteps.length ? { data: {
                ...(dynamicCtx?.purchaseId ? { purchaseId: dynamicCtx.purchaseId } : {}),
                stockCountGrid: true,
                categories: countSteps.map(s => s.config.category),
            } } : {}),
            ...(template.name === STOCK_COUNT_TEMPLATE_NAME ? {
                category: categoryValue || DEFAULT_CATEGORIES[0].value,
                productCount: steps.filter(s => s.id.startsWith("count-")).length,
                ...(() => {
                    const st = templateLibrary['conteo-inventario-v1'];
                    return {
                        ...(st?.aiConfig ? { aiConfig: st.aiConfig } : {}),
                        ...(st?.complianceConfig ? { complianceConfig: st.complianceConfig } : {}),
                        ...(st?.completionActions ? { completionActions: st.completionActions } : {}),
                    };
                })(),
            } : {}),
        };

        return await db.transaction(async (tx) => {
            const [instance] = await tx.insert(workflowInstances).values(instanceValues).returning();

            if (steps.length > 0) {
                await tx.insert(workflowInstanceSteps).values(
                    steps.map((step, index) => {
                        const hasDirectFields = 'systemQuantity' in step;
                        const value = hasDirectFields
                            ? JSON.stringify({
                                systemQuantity: (step as any).systemQuantity,
                                itemId: (step as any).itemId,
                                inputValue: 'value' in step ? (step as any).value ?? null : null,
                            })
                            : null;
                        return {
                            instanceId: instance.id,
                            stepId: step.id,
                            status: 'PENDING',
                            value,
                            // Congelamos la definición aquí porque este es el
                            // único punto donde los pasos existen completos: el
                            // conteo de inventario y `dynamicSource` ya se
                            // expandieron arriba y ese resultado no vive en
                            // ningún otro lado. Una revisión es un acta: debe
                            // seguir diciendo lo que se pidió el día que se
                            // ejecutó, aunque la plantilla cambie después.
                            stepOrder: index,
                            title: step.title ?? null,
                            type: step.type ?? null,
                            definition: step,
                        };
                    })
                );
            }

            return instance;
        });
    }

    static async getExecution(instanceId: string) {
        const instance = await db.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
        });

        if (!instance) return null;

        // Orden explícito: la tabla no tiene columna de orden y el heap de
        // Postgres no garantiza ninguno, así que dos peticiones podían devolver
        // los pasos en secuencias distintas. Cronológico (los no completados al
        // final) y desempatado por `id` para que sea estable entre llamadas. El
        // orden *canónico* de la bitácora lo impone la plantilla, en
        // `resolveStepDefinitions`.
        const steps = await db.query.workflowInstanceSteps.findMany({
            where: eq(workflowInstanceSteps.instanceId, instanceId),
            orderBy: [
                sql`${workflowInstanceSteps.completedAt} ASC NULLS LAST`,
                workflowInstanceSteps.id,
            ],
        });

        // Fetch user if needed
        let assignee = null;
        if (instance.assigneeId) {
            assignee = await db.query.users.findFirst({
                where: eq(users.id, instance.assigneeId)
            });
        }

        // La sucursal nunca se consultaba: la vista de revisión mostraba
        // "Sucursal: N/A" de forma permanente.
        const branch = await db.query.branches.findFirst({
            where: eq(branches.id, instance.branchId),
            columns: { id: true, name: true },
        });

        // Quién registró cada paso, en una sola consulta (no N+1). En una
        // revisión de cumplimiento la autoría del registro es parte del dato.
        const completedByIds = [...new Set(steps.map(s => s.completedBy).filter((id): id is string => !!id))];
        const stepAuthors = completedByIds.length > 0
            ? await db.query.users.findMany({
                where: inArray(users.id, completedByIds),
                columns: { id: true, name: true },
            })
            : [];
        const authorNames = new Map(stepAuthors.map(u => [u.id, u.name]));

        // Fetch template
        const template = await db.query.workflowTemplates.findFirst({
            where: eq(workflowTemplates.id, instance.workflowTemplateId)
        });

        let isBlindCount = false;
        if (template && (template.name === STOCK_COUNT_TEMPLATE_NAME || (instance.data as { stockCountGrid?: boolean })?.stockCountGrid) && template.companyId) {
            const company = await db.query.companies.findFirst({
                where: eq(companies.id, template.companyId)
            });
            isBlindCount = company?.blindStockCount || false;
        }

        const rawDefinitions = typeof template?.steps === 'string' ? JSON.parse(template.steps) : template?.steps;
        const definitions = Array.isArray(rawDefinitions) ? rawDefinitions as WorkflowStep[] : [];
        const orderedSteps = [...steps].sort((a, b) =>
            (a.stepOrder ?? definitions.findIndex(d => d.id === a.stepId)) - (b.stepOrder ?? definitions.findIndex(d => d.id === b.stepId)));
        const executionDefinitions = orderedSteps.map(s => s.definition ?? definitions.find(d => d.id === s.stepId)).filter(Boolean);

        return {
            ...instance,
            templateId: instance.workflowTemplateId,
            assignedTo: instance.assigneeId,
            createdAt: instance.createdAt?.toISOString(),
            completedAt: instance.completedAt?.toISOString(),
            steps: steps.map(s => ({
                ...s,
                value: s.value as string || "",
                status: s.status as "PENDING" | "IN_PROGRESS" | "COMPLETED" | "FAILED",
                completedAt: s.completedAt?.toISOString(),
                completedByName: s.completedBy ? authorNames.get(s.completedBy) ?? null : null,
            })),
            assignee,
            branch,
            template: template ? { ...template, steps: executionDefinitions.length ? executionDefinitions : definitions } : null,
            blindCount: isBlindCount
        };
    }

    /**
     * Aprueba o rechaza una ejecución ya completada.
     *
     * La revisión vive en `reviewStatus`, no en `status`: una ejecución aprobada
     * sigue siendo COMPLETED para el historial y los reportes de cumplimiento.
     *
     * Lanza WorkflowReviewError con un `code` que la ruta traduce a un HTTP
     * status; el mensaje ya viene en español y es apto para mostrarse al usuario.
     */
    static async reviewExecution(
        instanceId: string,
        data: { reviewStatus: 'APPROVED' | 'REJECTED'; reviewComment?: string },
        reviewer: { userId: string; role: Role; companyId: string; branchId: string | null }
    ) {
        const instance = await db.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
        });

        if (!instance) {
            throw new WorkflowReviewError("NOT_FOUND", "No encontramos esta ejecución.");
        }

        // Alcance completo antes de tocar nada: empresa (vía la sucursal, porque
        // la instancia no la guarda), sucursal del revisor y relación con la
        // ejecución. Antes sólo se comparaba la empresa de la plantilla, con lo
        // que un GERENTE de una sucursal podía aprobar el trabajo terminado de
        // otra de la misma empresa.
        //
        // Se traduce el `ApiError` a `WorkflowReviewError` para que la ruta de
        // revisión tenga un solo vocabulario de errores.
        try {
            await assertExecutionInScope(reviewer as ExecutionActor, {
                id: instance.id,
                branchId: instance.branchId,
                assigneeId: instance.assigneeId,
            });
        } catch (error) {
            if (isApiError(error)) {
                throw new WorkflowReviewError("FORBIDDEN", error.message);
            }
            throw error;
        }

        // Separación de funciones: quien hizo el trabajo no lo aprueba.
        //
        // El alcance anterior responde "¿puede este usuario ver esta
        // ejecución?" y no "¿la hizo?". Con las dos capas, un ADMIN al que le
        // asignan su propia ejecución podía revisarla y publicarla como
        // aprobada sin que nadie más la mirara. Se comprueba contra el
        // responsable y contra la autoría de los pasos, porque "no fui yo quien
        // la hizo" no es lo mismo que "nadie la hizo por mí".
        //
        // La excepción existe porque hay operaciones donde no hay nadie más: un
        // dueño solo no podría cerrar nada. Se concede con motivo, la concede
        // OWNER o SUPER_ADMIN, y queda registrada — así el caso raro es
        // auditable en lugar de ser un `if` en el código.
        if (await this.reviewerTrabajoEn(instance, reviewer.userId)) {
            const excepcion = await hayExcepcionVigente(reviewer.companyId, {
                domain: "WORKFLOW_REVIEW",
                rule: "SELF_REVIEW",
                resourceType: "workflow_instance",
                resourceId: instance.id,
            });

            if (!excepcion) {
                throw new WorkflowReviewError(
                    "FORBIDDEN",
                    "No puedes revisar una ejecución en la que participaste. Pide a otra persona de la gerencia que la revise."
                );
            }
        }

        if (instance.status !== "COMPLETED") {
            throw new WorkflowReviewError(
                "NOT_REVIEWABLE",
                "Sólo puedes revisar ejecuciones completadas."
            );
        }

        if (instance.reviewStatus === "APPROVED" || instance.reviewStatus === "REJECTED") {
            throw new WorkflowReviewError(
                "ALREADY_REVIEWED",
                instance.reviewStatus === "APPROVED"
                    ? "Esta ejecución ya fue aprobada."
                    : "Esta ejecución ya fue rechazada."
            );
        }

        // Rechazar sin decir por qué deja al operador sin nada que corregir.
        const comment = data.reviewComment?.trim() || "";
        if (data.reviewStatus === "REJECTED" && comment.length === 0) {
            throw new WorkflowReviewError(
                "COMMENT_REQUIRED",
                "Escribe el motivo del rechazo para que se pueda corregir."
            );
        }

        const [updated] = await db
            .update(workflowInstances)
            .set({
                reviewStatus: data.reviewStatus,
                reviewComment: comment || null,
                reviewedAt: new Date(),
                reviewedBy: reviewer.userId,
                updatedAt: new Date(),
            })
            .where(eq(workflowInstances.id, instanceId))
            .returning();

        return updated;
    }

    static async updateStep(
        instanceId: string,
        stepId: string,
        data: { value?: any, evidenceUrl?: string, comment?: string, status?: 'COMPLETED' | 'SKIPPED' | 'FAILED' | 'IN_PROGRESS' },
        ctx: StepUpdateContext
    ) {
        const now = new Date();
        const userId = ctx.performedBy;

        // Check if AI verification is needed
        let aiAnalysis = null;
        let currentStepDef: any = null;

        // Fetch template to get step definition (needed for AI and Branching)
        const instance = await db.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
        });

        if (!instance) {
            throw new WorkflowReviewError("NOT_FOUND", "No encontramos esta ejecución.");
        }

        // Contexto de sesión: la instancia se comprueba contra empresa, sucursal
        // y relación con el ejecutor ANTES de leer la plantilla y antes de
        // escribir. Con contexto de enlace, `validateSmartLink` ya respondió por
        // esta instancia y `performedBy` no es una persona sino un alias.
        if (ctx.kind === "session") {
            await assertExecutionInScope(ctx.actor, {
                id: instance.id,
                branchId: instance.branchId,
                assigneeId: instance.assigneeId,
            });
        }

        let template: any = null;
        let templateSteps: WorkflowStep[] = [];
        if (instance) {
            template = await db.query.workflowTemplates.findFirst({
                where: eq(workflowTemplates.id, instance.workflowTemplateId)
            });

            if (!template && instance.workflowTemplateId) {
                const { templateLibrary } = await import("@/templates");
                template = templateLibrary[instance.workflowTemplateId] || null;
            }

            if (template) {
                templateSteps = (typeof template.steps === 'string' ? JSON.parse(template.steps) : template.steps) as WorkflowStep[];
                currentStepDef = templateSteps.find(s => s.id === stepId);
            }
        }

        const savedStep = await db.query.workflowInstanceSteps.findFirst({
            where: and(eq(workflowInstanceSteps.instanceId, instanceId), eq(workflowInstanceSteps.stepId, stepId)),
        });
        currentStepDef = savedStep?.definition ?? currentStepDef;

        // Validar contrato del paso en servidor (C24 / H08)
        validarContratoDePaso({
            stepDef: currentStepDef,
            data,
            instance,
            savedStep,
            ctx,
        });

        if (currentStepDef?.type === 'STOCK_COUNT') {
            if (instance.status === 'COMPLETED' || savedStep?.status === 'COMPLETED') {
                throw ApiError.conflict('Este conteo ya fue enviado a revisión.');
            }
            if (!savedStep || !Array.isArray(currentStepDef.config?.rows)) {
                throw ApiError.badRequest('No encontramos los productos y lotes de este conteo.');
            }
            if (data.status === 'SKIPPED' || data.status === 'FAILED') {
                throw ApiError.badRequest('Completa todos los productos y lotes antes de enviar el conteo.');
            }
            try {
                data = { ...data, value: JSON.stringify(normalizeStockCount(
                    currentStepDef.config.rows, data.value ?? savedStep.value,
                    data.status === 'COMPLETED',
                )) };
            } catch (error) {
                throw ApiError.badRequest(error instanceof Error ? error.message : 'Conteo inválido.');
            }
        }

        if (!currentStepDef) {
            // Warn but proceed if we can't find def (though expected)
            console.warn(`[WorkflowExecution] Step definition not found: ${stepId}`);
        }

        if (data.status === 'COMPLETED' && (data.value || data.evidenceUrl) && currentStepDef) {
            // ... AI Logic ...

            const stepConfig = currentStepDef.config as any;

            // Transmitir configuración de IA a la ejecución (C25 / H07)
            const { resolveStepAiConfig } = await import("@/lib/workflows/ai-config-policy");
            const effectiveAiConfig = resolveStepAiConfig({
                stepDef: currentStepDef,
                instance,
                template,
            });

            if (stepConfig?.verificationRule) {
                // New: Verification Rule Engine Logic
                let urlToVerify = data.evidenceUrl || (currentStepDef.type === 'PHOTO' ? data.value : null);

                // Handle multiple evidence/photos (JSON stringified array)
                if (urlToVerify && typeof urlToVerify === 'string' && urlToVerify.trim().startsWith('[')) {
                    try {
                        const parsed = JSON.parse(urlToVerify);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            urlToVerify = parsed[0]; // Verify the first image
                        }
                    } catch (e) {
                        // Keep original string if parse fails
                    }
                }

                if (urlToVerify && typeof urlToVerify === 'string') {
                    const { VerificationEngine } = await import("./verification-engine");
                    const rule = stepConfig.verificationRule;
                    const result = await VerificationEngine.evaluate(urlToVerify, rule, effectiveAiConfig);

                    // Merge result while preserving backward compatibility for 'passed' field
                    aiAnalysis = {
                        ...result.aiResult,
                        passed: result.success, // Rule Engine determines the final outcome
                        verificationResult: result
                    };

                    // Update reason if failed by rule but passed by AI (e.g. low confidence)
                    if (result.aiResult.passed && !result.success) {
                        aiAnalysis.reason = `Verification Rule Failed: Low confidence or missing requirements. ${result.aiResult.reason}`;
                    }
                }
            } else if (currentStepDef?.aiVerification?.enabled || currentStepDef?.config?.aiVerification?.enabled) {
                // Legacy: Simple AI Verification
                let urlToVerify = data.evidenceUrl || (currentStepDef.type === 'PHOTO' ? data.value : null);

                // Handle multiple evidence/photos (JSON stringified array)
                if (urlToVerify && typeof urlToVerify === 'string' && urlToVerify.trim().startsWith('[')) {
                    try {
                        const parsed = JSON.parse(urlToVerify);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            urlToVerify = parsed[0]; // Verify the first image
                        }
                    } catch (e) {
                        // Keep original string
                    }
                }

                if (urlToVerify && typeof urlToVerify === 'string') {
                    const { AIService } = await import("./ai-service");
                    aiAnalysis = await AIService.verifyPhoto(
                        urlToVerify,
                        (currentStepDef.aiVerification?.prompt || currentStepDef.config?.aiVerification?.prompt || "Verify this photo."),
                        effectiveAiConfig
                    );
                }
            }
        }


        const [updatedStep] = await db.update(workflowInstanceSteps)
            .set({
                ...data,
                aiAnalysis: aiAnalysis, // Save AI result
                completedBy: userId,
                completedAt: data.status === 'COMPLETED' ? now : undefined
            })
            .where(and(
                eq(workflowInstanceSteps.instanceId, instanceId),
                eq(workflowInstanceSteps.stepId, stepId)
            ))
            .returning();

        // EVI-01 (Fase 2): reflejar la evidencia del paso en la tabla canónica
        // `evidence`. No es fatal: el paso ya quedó guardado y su columna
        // `evidence_url` sigue siendo la fuente de lectura durante la migración
        // por dominio. El reenvío del paso reemplaza la evidencia, no la acumula.
        if (data.evidenceUrl && updatedStep?.id && template?.companyId) {
            try {
                const { syncStepEvidence } = await import("@/lib/workflows/step-evidence");
                await syncStepEvidence({
                    companyId: template.companyId,
                    branchId: instance.branchId,
                    stepRowId: updatedStep.id,
                    evidenceUrl: data.evidenceUrl,
                    createdBy: userId,
                });
            } catch (error) {
                console.error("[WorkflowExecution] Error syncing canonical evidence:", error);
            }
        }

        // Check for incidents if step is completed
        let incidents: any[] = [];
        if (data.status === 'COMPLETED') {
            // Ejecutar acciones declaradas a nivel de paso (`step.actions`),
            // desacopladas de incidentes y aisladas para nunca bloquear el flujo.
            if (Array.isArray(currentStepDef?.actions) && currentStepDef.actions.length > 0) {
                try {
                    const { StepActionRunner } = await import('./step-action-runner');
                    await StepActionRunner.runStepActions(currentStepDef, {
                        instanceId,
                        branchId: instance.branchId,
                        companyId: template?.companyId ?? null,
                        stepId,
                        stepTitle: currentStepDef.title,
                        stepValue: data.value,
                        userId,
                        previousStatus: savedStep?.status ?? null,
                    });
                } catch (error) {
                    console.error('[WorkflowExecution] Error running step actions:', error);
                }
            }

            try {
                const { IncidentEngine } = await import('./incident-engine');
                incidents = await IncidentEngine.checkIncidentConditions(
                    instanceId,
                    stepId,
                    data.value,
                    aiAnalysis,
                    userId,
                    currentStepDef ?? undefined
                );

                if (incidents.length > 0) {
                    console.log(`[WorkflowExecution] ${incidents.length} incident(s) created for step ${stepId}`);
                }
            } catch (error) {
                console.error('[WorkflowExecution] Error checking incidents:', error);
            }

            // New: NOM-251 Expiration Check for Insumos (Fase 2)
            if (instance && instance.workflowTemplateId === 'tpl-recepcion-mercancia-v2' && stepId === 'paso-6') {
                let urlToVerify = data.evidenceUrl || data.value;
                if (urlToVerify && typeof urlToVerify === 'string' && urlToVerify.trim().startsWith('[')) {
                    try {
                        const parsed = JSON.parse(urlToVerify);
                        if (Array.isArray(parsed) && parsed.length > 0) {
                            urlToVerify = parsed[0];
                        }
                    } catch (e) {}
                }
                
                if (urlToVerify && typeof urlToVerify === 'string') {
                    try {
                        const { AIService } = await import("./ai-service");
                        const expirationDate = await AIService.extractExpirationDate(urlToVerify);
                        if (expirationDate) {
                            const daysLeft = Math.ceil((expirationDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
                            if (daysLeft >= 0 && daysLeft < 7) {
                                const { IncidentEngine } = await import('./incident-engine');
                                await IncidentEngine.createIncident(instanceId, stepId, {
                                    id: 'lr-insumo-caducidad-proxima',
                                    condition: 'true',
                                    severity: 'WARNING',
                                    message: `Alerta: Insumo con caducidad próxima (${daysLeft} días restantes)`,
                                    description: `El insumo recibido expira el ${expirationDate.toISOString().split('T')[0]}. Restan ${daysLeft} días de vida útil.`,
                                }, {
                                    value: data.value,
                                    aiResult: { passed: true, reason: `Fecha de caducidad extraída: ${expirationDate.toISOString().split('T')[0]}` },
                                    userId,
                                    branchId: instance.branchId
                                });
                            }
                        }
                    } catch (err) {
                        console.error('[WorkflowExecution] Error extracting expiration date:', err);
                    }
                }
            }


            // --- CONDITIONAL BRANCHING LOGIC ---
            const skippedStepIds: string[] = [];
            if (currentStepDef && currentStepDef.branches && currentStepDef.branches.length > 0) {
                try {
                    const { IncidentEngine } = await import('./incident-engine');

                    for (const branch of currentStepDef.branches) {
                        if (!branch.condition || !branch.targetStepId) continue;

                        const isMatch = IncidentEngine.evaluateCondition(branch.condition, {
                            value: data.value,
                            ai_result: aiAnalysis,
                        });

                        if (isMatch) {
                            console.log(`[WorkflowExecution] Branch matched: ${branch.condition} -> Skip to ${branch.targetStepId}`);

                            const allSteps = templateSteps;
                            const currentIndex = allSteps.findIndex(s => s.id === stepId);
                            const targetIndex = allSteps.findIndex(s => s.id === branch.targetStepId);

                            if (currentIndex !== -1 && targetIndex !== -1 && targetIndex > currentIndex) {
                                const stepsToSkip = allSteps.slice(currentIndex + 1, targetIndex);
                                const stepIdsToSkip = stepsToSkip.map(s => s.id);

                                if (stepIdsToSkip.length > 0) {
                                    await db.update(workflowInstanceSteps)
                                        .set({
                                            status: 'SKIPPED',
                                            completedAt: new Date(),
                                            completedBy: 'system'
                                        })
                                        .where(and(
                                            eq(workflowInstanceSteps.instanceId, instanceId),
                                            inArray(workflowInstanceSteps.stepId, stepIdsToSkip),
                                            eq(workflowInstanceSteps.status, 'PENDING')
                                        ));

                                    skippedStepIds.push(...stepIdsToSkip);
                                    console.log(`[WorkflowExecution] Skipped ${stepIdsToSkip.length} steps: ${stepIdsToSkip.join(', ')}`);
                                }
                            }
                            break; // Stop after first match
                        }
                    }
                } catch (err) {
                    console.error('[WorkflowExecution] Error processing branches:', err);
                }
            }

            // --- CONDITIONAL VISIBILITY LOGIC (`step.conditionalLogic`) ---
            const hasConditionalSteps = templateSteps.some((s) =>
                Boolean((s as unknown as { conditionalLogic?: { fieldId?: string } }).conditionalLogic?.fieldId)
            );
            if (hasConditionalSteps) {
                try {
                    const { findHiddenStepIdsToSkip } = await import('@/lib/workflows/step-visibility');
                    const instanceStepRows = await db.query.workflowInstanceSteps.findMany({
                        where: eq(workflowInstanceSteps.instanceId, instanceId),
                    });

                    const orderedDefs = [...instanceStepRows]
                        .sort((a, b) =>
                            (a.stepOrder ?? templateSteps.findIndex((t) => t.id === a.stepId)) -
                            (b.stepOrder ?? templateSteps.findIndex((t) => t.id === b.stepId))
                        )
                        .map((row) => {
                            const def = (row.definition ?? templateSteps.find((t) => t.id === row.stepId)) as
                                | { id?: string; conditionalLogic?: { fieldId?: string; operator?: string; value?: unknown } | null }
                                | undefined;
                            return {
                                id: row.stepId,
                                conditionalLogic: def?.conditionalLogic ?? null,
                            };
                        });

                    const hiddenStepIds = findHiddenStepIdsToSkip(
                        orderedDefs,
                        instanceStepRows.map((row) => ({
                            stepId: row.stepId,
                            status: row.status,
                            value: row.value,
                        }))
                    );

                    if (hiddenStepIds.length > 0) {
                        await db.update(workflowInstanceSteps)
                            .set({
                                status: 'SKIPPED',
                                completedAt: new Date(),
                                completedBy: 'system',
                            })
                            .where(and(
                                eq(workflowInstanceSteps.instanceId, instanceId),
                                inArray(workflowInstanceSteps.stepId, hiddenStepIds),
                                eq(workflowInstanceSteps.status, 'PENDING')
                            ));

                        for (const hiddenId of hiddenStepIds) {
                            if (!skippedStepIds.includes(hiddenId)) {
                                skippedStepIds.push(hiddenId);
                            }
                        }
                        console.log(`[WorkflowExecution] Auto-skipped hidden steps via conditionalLogic: ${hiddenStepIds.join(', ')}`);
                    }
                } catch (err) {
                    console.error('[WorkflowExecution] Error processing conditionalLogic:', err);
                }
            }
            // -----------------------------------

            // Check if we should auto-advance currentStepId or status of instance
            await this.checkProgress(instanceId, userId);

            // Check if any incident triggers remediation
            const remediationRequired = incidents.some((inc: any) =>
                inc.remediationProtocol &&
                (inc.status === 'IN_REMEDIATION' || inc.status === 'DETECTED')
            );

            return {
                step: updatedStep,
                incidents,
                aiAnalysis,
                remediationRequired,
                skippedStepIds,
            };
        }

        // Check if any incident triggers remediation
        const remediationRequired = incidents.some((inc: any) =>
            inc.remediationProtocol &&
            (inc.status === 'IN_REMEDIATION' || inc.status === 'DETECTED')
        );

        return {
            step: updatedStep,
            incidents,
            aiAnalysis,
            remediationRequired,
            skippedStepIds: [] as string[],
        };
    }


    /**
     * Recalcula el estado y la puntuación de una instancia.
     *
     * Público para que el motor de incidentes lo invoque al resolver un
     * incidente bloqueante: la instancia debe cerrarse en ese momento si el
     * checklist ya estaba terminado.
     */
    static async recalculateProgress(instanceId: string, userId?: string): Promise<CheckProgressResult> {
        return this.checkProgress(instanceId, userId);
    }

    /**
     * Recalcula el progreso y, si todos los pasos terminaron, transiciona la
     * instancia a COMPLETED ejecutando los efectos secundarios de terminación
     * (inventario, notificaciones, smart links, extractores vía Inngest).
     *
     * C27 — Hacer única la transición de finalización (H10):
     *
     * 1. Fast-path idempotente: si la instancia ya está COMPLETED, no se toca
     *    nada ni se re-ejecuta ningún efecto secundario.
     * 2. Bloqueo asesor por instancia (`pg_advisory_xact_lock`) dentro de una
     *    transacción para serializar transiciones concurrentes a COMPLETED.
     * 3. Doble comprobación dentro del bloqueo: otra transacción pudo
     *    completarla mientras se esperaba el lock.
     * 4. Transición atómica a COMPLETED con condición de estado
     *    (`status != 'COMPLETED'`): si otra tx ya la marcó, 0 filas y no se
     *    vuelve a disparar Inngest ni acciones de cierre.
     *
     * El bloqueo protege la transición entre llamadas a este método. Los
     * servicios síncronos anteriores usan conexiones propias; su atomicidad
     * no se deduce de esta transacción. El outbox sigue solo los extractores.
     */
    private static async checkProgress(instanceId: string, userId?: string): Promise<CheckProgressResult> {
        // Fast-path idempotente: si la instancia ya está COMPLETED, no se vuelve
        // a tocar nada. Evita re-ejecutar acciones de terminación (inventario,
        // notificaciones, extractores) ante llamadas duplicadas o concurrentes.
        const existente = await db.query.workflowInstances.findFirst({
            where: eq(workflowInstances.id, instanceId),
            columns: { id: true, status: true },
        });

        if (!existente) {
            return { completed: false, alreadyCompleted: false, blocked: false, notFound: true, score: 0 };
        }

        if (existente.status === 'COMPLETED') {
            console.log(`[WorkflowExecution] Instancia ${instanceId} ya está COMPLETED; transición idempotente, sin efectos secundarios.`);
            return { completed: false, alreadyCompleted: true, blocked: false, notFound: false, score: 0 };
        }

        // Bloqueo asesor por instancia para serializar transiciones concurrentes
        // a COMPLETED. Patrón idéntico a C11 (turnos) y tesorería:
        // pg_advisory_xact_lock dentro de una transacción.
        const resultado = await db.transaction(async (tx) => {
            await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${instanceId}, 0))`);

            // Doble comprobación dentro del bloqueo: otra tx pudo completarla
            // mientras esperábamos el lock.
            const instancia = await tx.query.workflowInstances.findFirst({
                where: eq(workflowInstances.id, instanceId),
                columns: { id: true, status: true, startedAt: true, branchId: true, assigneeId: true, data: true, workflowTemplateId: true },
            });

            if (!instancia) {
                return { completed: false, alreadyCompleted: false, blocked: false, notFound: true, score: 0 };
            }

            if (instancia.status === 'COMPLETED') {
                console.log(`[WorkflowExecution] Instancia ${instanceId} ya estaba COMPLETED tras bloqueo; idempotente.`);
                return { completed: false, alreadyCompleted: true, blocked: false, notFound: false, score: 0 };
            }

            const allSteps = await tx.query.workflowInstanceSteps.findMany({
                where: eq(workflowInstanceSteps.instanceId, instanceId),
            });

            const allCompleted = allSteps.every(
                s => s.status === 'COMPLETED' || s.status === 'SKIPPED' || s.status === 'FAILED'
            );
            const totalCount = allSteps.length;

            // Puntuación de cumplimiento: pasos COMPLETED sin fallo de verificación IA.
            const passedCount = allSteps.filter(s => {
                if (s.status !== 'COMPLETED') return false;
                if (s.aiAnalysis && (s.aiAnalysis as any).passed === false) return false;
                return true;
            }).length;

            const complianceScore = totalCount > 0 ? Math.round((passedCount / totalCount) * 100) : 0;

            if (!allCompleted) {
                await tx.update(workflowInstances)
                    .set({
                        status: 'IN_PROGRESS',
                        startedAt: instancia.startedAt ?? new Date(),
                        score: complianceScore,
                    })
                    .where(eq(workflowInstances.id, instanceId));

                return { completed: false, alreadyCompleted: false, blocked: false, notFound: false, score: complianceScore };
            }

            // Un incidente con acción BLOCK sin resolver impide cerrar el checklist:
            // se puede seguir capturando evidencia y remediando, pero no darlo por
            // hecho. Al resolverse, el motor de incidentes vuelve a llamar aquí.
            const { IncidentEngine } = await import('./incident-engine');
            const isBlocked = await IncidentEngine.hasBlockingIncidents(instanceId);

            if (isBlocked) {
                await tx.update(workflowInstances)
                    .set({ status: 'BLOCKED', score: complianceScore })
                    .where(eq(workflowInstances.id, instanceId));

                console.log(
                    `[WorkflowExecution] Instancia ${instanceId} bloqueada por incidente sin resolver; ` +
                    `no se cierra (pasos completos: ${allCompleted})`
                );

                return { completed: false, alreadyCompleted: false, blocked: true, notFound: false, score: complianceScore };
            }

            // Efectos secundarios de finalización: las acciones transaccionales
            // corren dentro de `tx` (con SAVEPOINT); las externas regresan en
            // `runPostCommitActions` para ejecutarse sólo tras el commit.
            let runPostCommitActions: (() => Promise<void>) | void;
            try {
                const { WorkflowActionRunner } = await import("./workflow-action-runner");
                runPostCommitActions = await WorkflowActionRunner.runCompletionActions(
                    instanceId,
                    userId || instancia.assigneeId || "",
                    tx,
                );
            } catch (error) {
                console.error("[WorkflowExecution] Error running completion actions:", error);
            }

            if ((instancia.data as { stockCountGrid?: boolean })?.stockCountGrid) {
                const { StockCountService } = await import('./stock-count-service');
                await StockCountService.completeStockCount(instanceId, userId || instancia.assigneeId || '', tx);
            }

            // Transición atómica a COMPLETED: la condición de estado evita que
            // dos transacciones concurrentes escriban COMPLETED dos veces.
            const [updated] = await tx.update(workflowInstances)
                .set({
                    status: 'COMPLETED',
                    completedAt: new Date(),
                    score: complianceScore,
                    // La entrega y el procesamiento tienen estados separados.
                    completionEffectsStatus: 'pending',
                })
                .where(
                    and(
                        eq(workflowInstances.id, instanceId),
                        sql`${workflowInstances.status} != 'COMPLETED'`
                    )
                )
                .returning();

            // Outbox (C28): persistir la intención de publicar el evento de
            // finalización junto con la transición (misma transacción), así un
            // fallo entre commit y envío no pierde el evento. El consumidor
            // durable `workflow-completion-recovery` lo publica y lo marca
            // delivered/failed con reintentos. Una fila por instancia.
            if (updated) {
                // Un error revierte la transición: nunca confirmar COMPLETED
                // sin haber persistido también la intención de publicación.
                await tx.insert(workflowCompletionOutbox).values({
                    instanceId,
                    intent: "workflow/instance.completed",
                    payload: { instanceId },
                    status: "pending",
                });
            }

            return {
                completed: !!updated,
                alreadyCompleted: false,
                blocked: false,
                notFound: false,
                score: complianceScore,
                runPostCommitActions,
            };
        });

        const { runPostCommitActions, ...publicResult } = resultado;

        if (publicResult.completed) {
            // Plan 5.5: marcar smart links USED sólo después de confirmar COMPLETED.
            try {
                const { SmartLinkService } = await import("./smart-link-service");
                await SmartLinkService.markUsedForInstance(instanceId);
            } catch (error) {
                console.error(`[WorkflowExecution] Error marking smart links used for ${instanceId}:`, error);
            }

            if (typeof runPostCommitActions === "function") {
                try {
                    await runPostCommitActions();
                } catch (error) {
                    console.error(`[WorkflowExecution] Error running post-commit completion actions for ${instanceId}:`, error);
                }
            }

            try {
                const { StockCountService } = await import('./stock-count-service');
                await StockCountService.notifyStockCountVariance(instanceId);
            } catch (error) {
                console.error('[WorkflowExecution] Error sending count variance alerts:', error);
            }
        }
        return publicResult;
    }
}
