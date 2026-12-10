/**
 * WhatsApp Evidence Processor
 *
 * Processes evidence (photos) submitted via WhatsApp for workflow steps
 */

import { db } from '@/lib/db';
import { eq, and } from 'drizzle-orm';
import { workflowInstanceSteps, workflowInstances, branches } from '@/lib/db/schema';
import { ConversationState } from './workflow-state-manager';
import { whatsappClient } from './client-factory';
import {
  buildWorkflowEvidenceKey,
  isR2ObjectKey,
} from '@/lib/storage/scoped-evidence';
import { generatePresignedUrl } from '@/lib/storage/r2-client';
import { VerificationEngine } from '@/lib/services/verification-engine';
import { VerificationType, type VerificationRule } from '@/lib/types/ai-verification';
import { WorkflowExecutionService } from '@/lib/services/workflow-execution-service';
import { r2Client } from '@/lib/r2-client';

export interface EvidenceProcessingResult {
  success: boolean;
  verificationMessage: string;
  score?: number;
  error?: string;
}

export class EvidenceProcessor {
  /**
   * Process evidence (photo) submitted via WhatsApp
   */
  async processEvidence(
    userPhone: string,
    state: ConversationState,
    mediaUrl: string
  ): Promise<EvidenceProcessingResult> {
    try {
      if (!state.workflowInstanceId || !state.currentStepId) {
        return {
          success: false,
          verificationMessage: '❌ Error: No hay un paso activo en el workflow.',
        };
      }

      // Download media from WhatsApp
      const downloadedMedia = await this.downloadMedia(mediaUrl);

      // Contexto de tenancy para el scope del storage: SIEMPRE desde BD
      // (instancia → sucursal → empresa), jamás del mensaje del usuario.
      const instanceCtx = await this.resolveInstanceContext(
        state.workflowInstanceId
      );
      if (!instanceCtx) {
        return {
          success: false,
          verificationMessage:
            '❌ Error: no se pudo determinar la sucursal/empresa del flujo.',
        };
      }

      // Upload to storage (R2 privado con jerarquía companies/{companyId}/...)
      const evidenceKey = await this.uploadToStorage(downloadedMedia, {
        companyId: instanceCtx.companyId,
        branchId: instanceCtx.branchId,
        instanceId: state.workflowInstanceId,
        stepId: state.currentStepId,
      });

      // La verificación AI necesita una URL fetchable; la key cruda no lo es.
      const aiFetchableUrl = isR2ObjectKey(evidenceKey)
        ? await generatePresignedUrl(evidenceKey)
        : evidenceKey;

      // Run AI verification server-side via VerificationEngine (never loopback HTTP without auth)
      const aiResult = await this.runAIVerification(
        aiFetchableUrl,
        state.currentStepId,
        state.workflowInstanceId
      );

      // Update workflow step with evidence and AI result
      await db
        .update(workflowInstanceSteps)
        .set({
          evidenceUrl: evidenceKey,
          status: aiResult?.passed ? 'COMPLETED' : 'PENDING',
          aiAnalysis: aiResult
            ? {
                passed: aiResult.passed,
                confidence: aiResult.confidence,
                reason: aiResult.reason,
                detectedObjects: aiResult.detectedObjects,
                requiresManualReview: aiResult.requiresManualReview,
              }
            : null,
          completedAt: aiResult?.passed ? new Date() : null,
          completedBy: state.userId,
        })
        .where(
          and(
            eq(workflowInstanceSteps.instanceId, state.workflowInstanceId),
            eq(workflowInstanceSteps.stepId, state.currentStepId)
          )
        );

      // Route completion through WorkflowExecutionService so COMPLETED status, IncidentEngine, and Outbox fire identically to Web
      await WorkflowExecutionService.recalculateProgress(
        state.workflowInstanceId,
        state.userId ?? undefined
      );

      // Format verification message
      const verificationMessage = this.formatVerificationMessage(aiResult);

      return {
        success: true,
        verificationMessage,
        score: aiResult?.confidence,
      };
    } catch (error) {
      console.error('[EvidenceProcessor] Error processing evidence:', error);
      return {
        success: false,
        verificationMessage: '❌ Error al procesar la evidencia. Por favor intenta de nuevo.',
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Resuelve (companyId, branchId) de la instancia: la empresa vive en la
   * sucursal (`workflow_instances` no tiene company_id propio).
   */
  private async resolveInstanceContext(
    instanceId: string
  ): Promise<{ companyId: string; branchId: string } | null> {
    try {
      const rows = await db
        .select({
          branchId: workflowInstances.branchId,
          companyId: branches.companyId,
        })
        .from(workflowInstances)
        .leftJoin(branches, eq(workflowInstances.branchId, branches.id))
        .where(eq(workflowInstances.id, instanceId))
        .limit(1);

      const row = rows[0];
      if (!row?.companyId || !row.branchId) return null;
      return { companyId: row.companyId, branchId: row.branchId };
    } catch (error) {
      console.error('[EvidenceProcessor] Error resolviendo contexto:', error);
      return null;
    }
  }

  /**
   * Download media from WhatsApp/WasenderAPI
   */
  private async downloadMedia(mediaUrl: string): Promise<Buffer> {
    try {
      const response = await fetch(mediaUrl);
      if (!response.ok) {
        throw new Error(`Failed to download media: ${response.statusText}`);
      }

      const buffer = Buffer.from(await response.arrayBuffer());
      return buffer;
    } catch (error) {
      console.error('[EvidenceProcessor] Error downloading media:', error);
      throw error;
    }
  }

  /**
   * Upload media to R2 privado bajo la jerarquía multi-tenant.
   * Devuelve la KEY del objeto (no una URL pública): la exposición se hace vía
   * URLs presignadas de corta vida en los endpoints de lectura.
   */
  private async uploadToStorage(
    mediaBuffer: Buffer,
    scope: {
      companyId: string;
      branchId: string;
      instanceId: string;
      stepId: string;
    }
  ): Promise<string> {
    try {
      // R2 privado con jerarquía companies/{companyId}/branches/{branchId}/...
      if (r2Client.isConfigured()) {
        const key = buildWorkflowEvidenceKey(
          scope.companyId,
          scope.branchId,
          scope.instanceId,
          scope.stepId
        );
        const storedKey = await r2Client.uploadFile(mediaBuffer, key, 'image/jpeg');
        console.log(`[EvidenceProcessor] Uploaded to R2 (scoped): ${storedKey}`);
        return storedKey;
      }

      // Fallback: Return a placeholder URL for local development
      const filename = `whatsapp-evidence-${Date.now()}.jpg`;
      const url = `/uploads/${filename}`;
      console.log(`[EvidenceProcessor] R2 not configured, using placeholder: ${url}`);
      return url;
    } catch (error) {
      console.error('[EvidenceProcessor] Error uploading to storage:', error);
      throw error;
    }
  }

  /**
   * Run AI verification on evidence directly server-side via VerificationEngine.
   * Never auto-approves on error: failures keep the step PENDING for supervisor review.
   */
  private async runAIVerification(
    imageUrl: string,
    stepId: string,
    instanceId: string
  ): Promise<{
    passed: boolean;
    confidence: number;
    reason: string;
    requiresManualReview: boolean;
    detectedObjects?: string[];
    id?: string;
  } | null> {
    try {
      const stepConfig = await this.getStepConfiguration(stepId, instanceId);
      const expectedObjects = stepConfig?.expectedEvidence
        ? [stepConfig.expectedEvidence]
        : ['evidencia operativa'];

      const rule: VerificationRule = {
        type: VerificationType.CLASIFICACION,
        verificationType: VerificationType.CLASIFICACION,
        expectedObjects,
        requiredElements: expectedObjects,
        minConfidence: 0.85,
        ...stepConfig?.config?.verificationRule,
      };

      const result = await VerificationEngine.evaluate(imageUrl, rule);

      return {
        passed: result.success && !result.requiresManualReview,
        confidence: result.aiResult.confidence,
        reason: result.aiResult.reason || (result.success ? 'Verificación completada exitosamente.' : 'Requiere revisión manual.'),
        detectedObjects: result.aiResult.detectedObjects || [],
        requiresManualReview: result.requiresManualReview,
      };
    } catch (error) {
      console.error('[EvidenceProcessor] Error running AI verification:', error);
      // Fail-closed: never auto-approve on AI error; route to manual review
      return {
        passed: false,
        confidence: 0,
        reason: 'No se pudo verificar automáticamente. La evidencia quedó pendiente de revisión manual.',
        detectedObjects: [],
        requiresManualReview: true,
      };
    }
  }

  /**
   * Get step configuration from workflow template
   */
  private async getStepConfiguration(stepId: string, instanceId: string): Promise<{
    expectedEvidence?: string;
    config?: { verificationRule?: VerificationRule };
  } | null> {
    try {
      // Get the workflow instance to find the template
      const { workflowInstances, workflowTemplates } = await import('@/lib/db/schema');
      const instance = await db.query.workflowInstances.findFirst({
        where: eq(workflowInstances.id, instanceId),
      });

      if (!instance) return null;

      // Find the step in the template
      const template = await db.query.workflowTemplates.findFirst({
        where: eq(workflowTemplates.id, instance.workflowTemplateId),
      });

      if (!template?.steps) return null;

      const steps = template.steps as Array<{
        id?: string;
        expectedEvidence?: string;
        label?: string;
        config?: { verificationRule?: VerificationRule };
      }>;
      const step = steps.find(s => s.id === stepId || s.label === stepId);

      return step || null;
    } catch (error) {
      console.error('[EvidenceProcessor] Error getting step configuration:', error);
      return null;
    }
  }

  /**
   * Format AI verification result into WhatsApp message
   */
  private formatVerificationMessage(aiResult: {
    passed: boolean;
    confidence: number;
    reason: string;
    requiresManualReview: boolean;
  } | null): string {
    if (!aiResult) {
      return '⚠️ *Verificación Pendiente*\n\nLa evidencia fue recibida pero no pudo ser verificada automáticamente. Será revisada por un supervisor.';
    }

    const icon = aiResult.passed ? '✅' : '❌';
    const status = aiResult.passed ? 'Aprobada' : aiResult.requiresManualReview ? 'Pendiente de revisión' : 'Rechazada';

    return `${icon} *Verificación AI*\n\nConfianza: ${Math.round(aiResult.confidence * 100)}%\nResultado: ${status}\n${aiResult.reason}`;
  }
}

// Singleton instance
export const evidenceProcessor = new EvidenceProcessor();
