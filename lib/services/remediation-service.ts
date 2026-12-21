import { db } from '@/lib/db';
import { incidents, remediationActions, branchComplianceServices, complianceServiceHistory, branches } from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';

/**
 * RemediationService - Manages guided self-fix remediation protocols
 * 
 * Responsibilities:
 * - Start remediation protocols from incidents
 * - Track remediation attempts
 * - Validate remediation completion
 * - Trigger escalation if remediation fails
 */
export class RemediationService {
    /**
     * Starts a remediation protocol for an incident
     * 
     * @param incident - The incident to remediate
     * @returns Remediation instructions for the first step
     */
    static async startRemediationProtocol(incident: any) {
        try {
            console.log(`[RemediationService] Starting remediation for incident ${incident.id}`);

            const protocol = incident.remediationProtocol as any;

            if (!protocol || !protocol.enabled) {
                console.log('[RemediationService] No remediation protocol configured');
                return null;
            }

            if (!protocol.steps || protocol.steps.length === 0) {
                console.log('[RemediationService] No remediation steps defined');
                return null;
            }

            // Update incident status
            await db
                .update(incidents)
                .set({
                    status: 'IN_REMEDIATION',
                    metadata: {
                        ...(incident.metadata as any),
                        remediationStartedAt: new Date().toISOString(),
                        remediationCurrentStep: 0,
                        remediationAttempts: 0,
                        remediationMaxAttempts: protocol.maxAttempts || 2,
                    },
                })
                .where(eq(incidents.id, incident.id));

            // Programar enforcement durable de timeoutMinutes vía Inngest
            const rawTimeout = Number(protocol.timeoutMinutes);
            const timeoutMinutes =
                Number.isFinite(rawTimeout) && rawTimeout > 0 ? Math.round(rawTimeout) : 0;
            if (timeoutMinutes > 0) {
                try {
                    const { inngest } = await import('@/lib/inngest/client');
                    await inngest.send({
                        name: 'incident/remediation.started',
                        data: {
                            incidentId: incident.id,
                            timeoutMinutes,
                        },
                    });
                } catch (err) {
                    console.error('[RemediationService] Error scheduling remediation timeout:', err);
                }
            }

            // Check if first step is external_service (either legacy step.type or unified verification.type)
            const firstStep = protocol.steps[0];
            if (
                firstStep.type === 'external_service' ||
                firstStep.verification?.type === 'external_service'
            ) {
                return await this.handleExternalServiceStep(incident, {
                    ...firstStep,
                    complianceServiceType:
                        firstStep.complianceServiceType ||
                        firstStep.verification?.complianceServiceType,
                });
            }

            console.log('[RemediationService] Remediation started, first step:', firstStep.instruction);

            return {
                incidentId: incident.id,
                step: 0,
                totalSteps: protocol.steps.length,
                instruction: firstStep.instruction,
                waitSeconds: firstStep.waitSeconds,
                verification: firstStep.verification,
            };
        } catch (error) {
            console.error('[RemediationService] Error starting remediation:', error);
            throw error;
        }
    }

    /**
     * Handles an external_service step by pausing remediation, looking up
     * the branch compliance service config, creating a remediation action,
     * and notifying the manager.
     */
    static async handleExternalServiceStep(incident: any, step: any) {
        try {
            console.log(`[RemediationService] External service required: ${step.complianceServiceType}`);

            const [serviceConfig] = await db
                .select()
                .from(branchComplianceServices)
                .where(and(
                    eq(branchComplianceServices.branchId, incident.branchId),
                    eq(branchComplianceServices.serviceType, step.complianceServiceType),
                    eq(branchComplianceServices.isActive, true)
                ))
                .limit(1);

            // El companyId sale de la sucursal, NO del serviceConfig: el caso que
            // más importa es justamente el de una sucursal sin proveedor activo
            // (no hay serviceConfig del que sacarlo), y company_id es uuid NOT NULL,
            // así que el `|| ''` anterior reventaba el insert y tumbaba el paso entero.
            const [branch] = await db
                .select({ companyId: branches.companyId })
                .from(branches)
                .where(eq(branches.id, incident.branchId))
                .limit(1);

            if (!branch?.companyId) {
                console.error(
                    `[RemediationService] Branch ${incident.branchId} not found for incident ${incident.id}; ` +
                    'no se crea la acción de remediación (evitar fila sin tenant).'
                );
                throw new Error(`Sucursal ${incident.branchId} no encontrada al crear la acción de remediación`);
            }

            const [action] = await db
                .insert(remediationActions)
                .values({
                    incidentId: incident.id,
                    serviceConfigId: serviceConfig?.id ?? null,
                    branchId: incident.branchId,
                    companyId: branch.companyId,
                    actionType: 'SCHEDULE_COMPLIANCE_SERVICE',
                    serviceType: step.complianceServiceType,
                    workflowTemplateId: step.workflowTemplateId || serviceConfig?.workflowTemplateId,
                    status: 'PENDING',
                })
                .returning();

            await db
                .update(incidents)
                .set({ status: 'AWAITING_EXTERNAL' })
                .where(eq(incidents.id, incident.id));

            await this.notifyManagerExternalService(incident, step, serviceConfig);

            console.log(`[RemediationService] External service action created: ${action.id}`);

            return {
                incidentId: incident.id,
                requiresExternalService: true,
                remediationActionId: action.id,
                serviceType: step.complianceServiceType,
                instruction: step.instruction,
                message: `Se requiere coordinar servicio externo: ${step.complianceServiceType}`,
            };
        } catch (error) {
            console.error('[RemediationService] Error handling external service step:', error);
            throw error;
        }
    }

    /**
     * Notifies the manager about an external service requirement
     */
    static async notifyManagerExternalService(incident: any, step: any, serviceConfig: any) {
        try {
            const { EscalationService } = await import('./escalation-service');
            const branchName = serviceConfig?.serviceName || step.complianceServiceType;

            await EscalationService.notifyRoles(
                incident.branchId,
                ['GERENTE', 'ADMIN'],
                `🚨 Se requiere coordinar ${branchName} en la sucursal.\n\n${step.instruction}`,
                'whatsapp'
            );
        } catch (error) {
            console.error('[RemediationService] Error notifying manager:', error);
        }
    }

    /**
     * Tracks a remediation attempt
     * 
     * @param incidentId - Incident ID
     * @param stepIndex - Current step index
     * @param success - Whether the attempt was successful
     * @returns Next step or completion status
     */
    /**
     * Guarda una entrada del historial de evidencia del incidente.
     *
     * La evidencia no se persistia en ningun lado: `trackRemediationAttempt`
     * solo lleva el contador de intentos, asi que la foto que el empleado
     * subio y el veredicto de la IA se perdian en cuanto respondia la ruta.
     * Sin historial no hay forma de auditar por que se cerro un incidente, que
     * es justo lo que pide NOM-251 cuando la corrective action se cuestiona.
     *
     * Va en `metadata.evidenceHistory` y no en una tabla nueva a proposito: es
     * un anexo de solo-lectura del incidente, no una entidad con vida propia, y
     * evita una migracion en una tabla caliente.
     *
     * Ojo al orden: quien llame a esto debe hacerlo **antes** de
     * `trackRemediationAttempt`, que vuelve a leer el incidente y hace spread
     * de `metadata`. Al reves, el contador de intentos pisa el historial.
     */
    static async recordEvidence(
        incidentId: string,
        entry: {
            stepIndex: number;
            value?: unknown;
            evidenceUrl?: string;
            aiResult?: Record<string, unknown> | null;
            passed: boolean;
            submittedBy?: string | null;
        }
    ): Promise<void> {
        const [incident] = await db
            .select({ metadata: incidents.metadata })
            .from(incidents)
            .where(eq(incidents.id, incidentId))
            .limit(1);

        if (!incident) return;

        const metadata = (incident.metadata as any) ?? {};
        const history = Array.isArray(metadata.evidenceHistory)
            ? metadata.evidenceHistory
            : [];

        const ai = entry.aiResult as any;
        const confianza =
            typeof ai?.details?.confidence === 'number'
                ? ai.details.confidence
                : typeof ai?.confidence === 'number'
                    ? ai.confidence
                    : null;

        history.push({
            stepIndex: entry.stepIndex,
            type: entry.evidenceUrl ? 'photo' : 'text',
            content: entry.evidenceUrl ?? (entry.value == null ? '' : String(entry.value)),
            passed: entry.passed,
            aiReason: ai?.reason ?? null,
            aiConfidence: confianza,
            submittedBy: entry.submittedBy ?? null,
            createdAt: new Date().toISOString(),
        });

        await db
            .update(incidents)
            .set({ metadata: { ...metadata, evidenceHistory: history } })
            .where(eq(incidents.id, incidentId));
    }

    static async trackRemediationAttempt(
        incidentId: string,
        stepIndex: number,
        success: boolean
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

            const metadata = incident.metadata as any;
            const protocol = incident.remediationProtocol as any;

            if (!protocol || !protocol.steps) {
                throw new Error('No remediation protocol configured');
            }

            const currentAttempts = (metadata.remediationAttempts || 0) + 1;
            const maxAttempts = metadata.remediationMaxAttempts || protocol.maxAttempts || 2;

            console.log(`[RemediationService] Attempt ${currentAttempts}/${maxAttempts} for incident ${incidentId}`);

            if (success) {
                // Move to next step or complete
                const nextStepIndex = stepIndex + 1;

                if (nextStepIndex >= protocol.steps.length) {
                    // Remediation complete
                    await db
                        .update(incidents)
                        .set({
                            status: 'RESOLVED',
                            resolvedAt: new Date(),
                            resolution: 'Remediación completada por protocolo',
                            metadata: {
                                ...metadata,
                                remediationCompletedAt: new Date().toISOString(),
                                remediationAttempts: currentAttempts,
                            },
                        })
                        .where(eq(incidents.id, incidentId));

                    console.log('[RemediationService] Remediation completed successfully');

                    // Post-resolution cleanup: cancel escalations and unblock workflow
                    const { IncidentEngine } = await import('./incident-engine');
                    await IncidentEngine.afterResolution(incidentId, incident.instanceId);

                    return {
                        completed: true,
                        message: 'Remediación completada exitosamente',
                    };
                } else {
                    // Move to next step
                    const nextStep = protocol.steps[nextStepIndex];

                    // Los intentos son por paso: avanzar reinicia el contador. Si
                    // se acumularan, un protocolo de 3 pasos con maxAttempts=2
                    // se bloquearía sin haber fallado nunca.
                    await db
                        .update(incidents)
                        .set({
                            metadata: {
                                ...metadata,
                                remediationCurrentStep: nextStepIndex,
                                remediationAttempts: 0,
                            },
                        })
                        .where(eq(incidents.id, incidentId));

                    // Check if next step requires external service
                    if (
                        nextStep.type === 'external_service' ||
                        nextStep.verification?.type === 'external_service'
                    ) {
                        return await this.handleExternalServiceStep(incident, {
                            ...nextStep,
                            complianceServiceType:
                                nextStep.complianceServiceType ||
                                nextStep.verification?.complianceServiceType,
                        });
                    }

                    console.log('[RemediationService] Moving to next step:', nextStepIndex);

                    return {
                        completed: false,
                        step: nextStepIndex,
                        totalSteps: protocol.steps.length,
                        instruction: nextStep.instruction,
                        waitSeconds: nextStep.waitSeconds,
                        verification: nextStep.verification,
                    };
                }
            } else {
                // Attempt failed
                if (currentAttempts >= maxAttempts) {
                    // Max attempts reached, trigger escalation
                    console.log('[RemediationService] Max attempts reached, triggering escalation');

                    await db
                        .update(incidents)
                        .set({
                            status: 'ESCALATED',
                            metadata: {
                                ...metadata,
                                remediationFailedAt: new Date().toISOString(),
                                remediationAttempts: currentAttempts,
                                remediationFailed: true,
                            },
                        })
                        .where(eq(incidents.id, incidentId));

                    // Trigger escalation
                    const escalationChain = incident.escalationChain as any[];
                    if (escalationChain && escalationChain.length > 0) {
                        const { EscalationService } = await import('./escalation-service');

                        // Find escalation level with triggerCondition = 'remediation_failed'
                        const failureLevel = escalationChain.find(
                            level => level.triggerCondition === 'remediation_failed'
                        );

                        if (failureLevel) {
                            await EscalationService.manualEscalate(
                                incidentId,
                                failureLevel.level,
                                'system'
                            );
                        }
                    }

                    return {
                        completed: false,
                        failed: true,
                        message: 'Remediación fallida: se agotaron los intentos',
                    };
                } else {
                    // Retry same step
                    await db
                        .update(incidents)
                        .set({
                            metadata: {
                                ...metadata,
                                remediationAttempts: currentAttempts,
                            },
                        })
                        .where(eq(incidents.id, incidentId));

                    const currentStep = protocol.steps[stepIndex];

                    return {
                        completed: false,
                        retry: true,
                        attemptsRemaining: maxAttempts - currentAttempts,
                        step: stepIndex,
                        totalSteps: protocol.steps.length,
                        instruction: currentStep.instruction,
                        waitSeconds: currentStep.waitSeconds,
                        verification: currentStep.verification,
                    };
                }
            }
        } catch (error) {
            console.error('[RemediationService] Error tracking remediation attempt:', error);
            throw error;
        }
    }

    /**
     * Validates remediation completion based on verification criteria
     * 
     * @param incidentId - Incident ID
     * @param stepIndex - Current step index
     * @param newValue - New value submitted (e.g., new photo, new reading)
     * @param aiResult - AI verification result (if applicable)
     * @returns Validation result
     */
    static async validateRemediationCompletion(
        incidentId: string,
        stepIndex: number,
        newValue: any,
        aiResult?: any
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

            const protocol = incident.remediationProtocol as any;
            if (!protocol || !protocol.steps || !protocol.steps[stepIndex]) {
                throw new Error('Invalid remediation step');
            }

            const step = protocol.steps[stepIndex];
            const verification = step.verification;

            if (!verification) {
                // No verification required, assume success
                return { passed: true, reason: 'No verification required' };
            }

            // Handle different verification types
            if (verification.type === 'ai_photo_verification') {
                if (!aiResult) {
                    return { passed: false, reason: 'AI verification required but not provided' };
                }

                // Check if AI result meets target condition
                const targetCondition = verification.targetCondition;
                if (targetCondition) {
                    // Evaluate condition (e.g., "ai_result.passed == true")
                    const { IncidentEngine } = await import('./incident-engine');
                    const passed = IncidentEngine.evaluateCondition(targetCondition, {
                        ai_result: aiResult,
                        value: newValue,
                    });

                    return {
                        passed,
                        reason: passed
                            ? 'AI verification passed'
                            : `AI verification failed: ${aiResult.reason}`,
                    };
                }

                return {
                    passed: aiResult.passed,
                    reason: aiResult.reason,
                };
            }

            if (verification.type === 'value_comparison') {
                // Compare new value against target (coercing numeric strings to numbers
                // so "10" <= "4" compares numerically as 10 <= 4 instead of lexicographically)
                const target = verification.target;
                const operator = verification.operator || '==';
                const numValue = typeof newValue === 'number'
                    ? newValue
                    : typeof newValue === 'string' && newValue.trim() !== ''
                        ? Number(newValue)
                        : Number.NaN;
                const numTarget = typeof target === 'number'
                    ? target
                    : typeof target === 'string' && target.trim() !== ''
                        ? Number(target)
                        : Number.NaN;
                const useNumeric = Number.isFinite(numValue) && Number.isFinite(numTarget);
                const lhs = useNumeric ? numValue : newValue;
                const rhs = useNumeric ? numTarget : target;

                let passed = false;
                switch (operator) {
                    case '==':
                        passed = lhs == rhs;
                        break;
                    case '>':
                        passed = lhs > rhs;
                        break;
                    case '<':
                        passed = lhs < rhs;
                        break;
                    case '>=':
                        passed = lhs >= rhs;
                        break;
                    case '<=':
                        passed = lhs <= rhs;
                        break;
                }

                return {
                    passed,
                    reason: passed
                        ? 'Value meets target criteria'
                        : `Value ${newValue} does not meet criteria (${operator} ${target})`,
                };
            }

            // Default: assume success if no specific verification
            return { passed: true, reason: 'Verification completed' };
        } catch (error) {
            console.error('[RemediationService] Error validating remediation:', error);
            return { passed: false, reason: `Validation error: ${error}` };
        }
    }

    /**
     * Gets remediation status for an incident
     */
    static async getRemediationStatus(incidentId: string) {
        const [incident] = await db
            .select()
            .from(incidents)
            .where(eq(incidents.id, incidentId))
            .limit(1);

        if (!incident) {
            return null;
        }

        const metadata = (incident.metadata ?? {}) as any;
        const protocol = incident.remediationProtocol as any;
        const currentStep = metadata.remediationCurrentStep || 0;

        return {
            incidentId: incident.id,
            status: incident.status,
            currentStep,
            totalSteps: protocol?.steps?.length || 0,
            attempts: metadata.remediationAttempts || 0,
            maxAttempts: metadata.remediationMaxAttempts || protocol?.maxAttempts || 2,
            startedAt: metadata.remediationStartedAt,
            completedAt: metadata.remediationCompletedAt,
            failedAt: metadata.remediationFailedAt,
            // Criterio de verificación del paso en curso: lo necesita quien
            // recibe la evidencia para saber si debe analizar la foto con IA.
            currentStepVerification: protocol?.steps?.[currentStep]?.verification as
                | { type?: string; prompt?: string; targetCondition?: string; target?: unknown; operator?: string }
                | undefined,
        };
    }

    /**
     * Completes an external service remediation, resolves the linked incident,
     * updates compliance service history, and notifies management.
     */
    static async completeExternalServiceRemediation(instanceId: string, scheduleId?: string) {
        try {
            console.log(`[RemediationService] Completing external service remediation for instance ${instanceId}`);

            // Find remediation action linked to workflow instance or schedule
            let action;
            if (scheduleId) {
                [action] = await db
                    .select()
                    .from(remediationActions)
                    .where(eq(remediationActions.scheduleId, scheduleId))
                    .limit(1);
            }

            if (!action) {
                [action] = await db
                    .select()
                    .from(remediationActions)
                    .where(eq(remediationActions.workflowInstanceId, instanceId))
                    .limit(1);
            }

            if (!action) {
                console.log(`[RemediationService] No remediation action found for instance ${instanceId} / schedule ${scheduleId}`);
                return null;
            }

            const now = new Date();

            // 1. Update remediation action
            await db
                .update(remediationActions)
                .set({
                    status: 'COMPLETED',
                    workflowInstanceId: instanceId,
                    completedAt: now,
                    result: 'PASSED',
                    updatedAt: now,
                })
                .where(eq(remediationActions.id, action.id));

            // 2. Resolve linked incident
            await db
                .update(incidents)
                .set({
                    status: 'RESOLVED',
                    resolvedAt: now,
                    resolvedBy: 'system',
                    resolution: `Servicio externo de remediación (${action.serviceType}) completado exitosamente via workflow.`,
                    updatedAt: now,
                })
                .where(eq(incidents.id, action.incidentId));

            // 3. Cancel escalations
            try {
                const { EscalationService } = await import('./escalation-service');
                await EscalationService.cancelEscalation(action.incidentId);
            } catch (err) {
                console.error('[RemediationService] Error cancelling escalation:', err);
            }

            // 4. Update compliance service history & config if applicable
            if (action.serviceConfigId) {
                await db
                    .update(complianceServiceHistory)
                    .set({
                        completedDate: now,
                        result: 'PASSED',
                        workflowInstanceId: instanceId,
                        updatedAt: now,
                    })
                    .where(eq(complianceServiceHistory.serviceConfigId, action.serviceConfigId));

                await db
                    .update(branchComplianceServices)
                    .set({
                        lastServiceDate: now,
                        updatedAt: now,
                    })
                    .where(eq(branchComplianceServices.id, action.serviceConfigId));
            }

            // 5. Notify Manager
            try {
                const { EscalationService } = await import('./escalation-service');
                await EscalationService.notifyRoles(
                    action.branchId,
                    ['GERENTE', 'ADMIN'],
                    `✅ Servicio de remediación (*${action.serviceType}*) completado exitosamente.\n\nIncidente resuelto automáticamente.`,
                    'whatsapp'
                );
            } catch (err) {
                console.error('[RemediationService] Error notifying manager of completion:', err);
            }

            return { success: true, incidentId: action.incidentId, actionId: action.id };
        } catch (error) {
            console.error('[RemediationService] Error completing external service remediation:', error);
            throw error;
        }
    }

    /**
     * Aplica el vencimiento de `timeoutMinutes` de un protocolo de remediación.
     * Si el incidente sigue en `IN_REMEDIATION`, marca `remediationTimedOut`, cambia
     * el estado a `ESCALATED` y dispara el nivel `remediation_failed` / `no_response`
     * de `escalationChain` (o `incident/detected` si no hay cadena configurada).
     */
    static async handleRemediationTimeout(incidentId: string): Promise<{
        timedOut: boolean;
        skipped: boolean;
        reason?: string;
        via?: 'escalation_chain' | 'incident_detected';
        level?: number;
    }> {
        const [incident] = await db
            .select()
            .from(incidents)
            .where(eq(incidents.id, incidentId))
            .limit(1);

        if (!incident) {
            return { timedOut: false, skipped: true, reason: 'not_found' };
        }

        if (incident.status !== 'IN_REMEDIATION') {
            return { timedOut: false, skipped: true, reason: `status_${incident.status}` };
        }

        const existingMetadata = (incident.metadata ?? {}) as Record<string, unknown>;
        await db
            .update(incidents)
            .set({
                status: 'ESCALATED',
                metadata: {
                    ...existingMetadata,
                    remediationTimedOut: true,
                    remediationFailed: true,
                    remediationTimedOutAt: new Date().toISOString(),
                },
                updatedAt: new Date(),
            })
            .where(eq(incidents.id, incidentId));

        const escalationChain = Array.isArray(incident.escalationChain)
            ? (incident.escalationChain as Array<{
                  level?: number;
                  triggerCondition?: string;
                  triggerAfterMinutes?: number;
                  afterMinutes?: number;
                  notifyRoles?: string[];
                  channel?: string;
                  message?: string;
              }>)
            : [];

        if (escalationChain.length > 0) {
            const targetLevel =
                escalationChain.find((l) => l.triggerCondition === 'remediation_failed') ??
                escalationChain.find((l) => l.triggerCondition === 'no_response') ??
                escalationChain[0];

            const { EscalationService } = await import('./escalation-service');
            await EscalationService.executeEscalationLevel(incidentId, {
                afterMinutes: targetLevel.afterMinutes ?? targetLevel.triggerAfterMinutes ?? 0,
                ...targetLevel,
            });

            return {
                timedOut: true,
                skipped: false,
                via: 'escalation_chain',
                level: targetLevel.level ?? 1,
            };
        }

        const { inngest } = await import('@/lib/inngest/client');
        await inngest.send({
            name: 'incident/detected',
            data: { incidentId },
        });

        return {
            timedOut: true,
            skipped: false,
            via: 'incident_detected',
        };
    }
}

