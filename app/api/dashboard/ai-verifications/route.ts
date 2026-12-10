import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { workflowInstanceSteps, workflowInstances, workflowTemplates, users, branches } from "@/lib/db/schema";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import { withTenantAuth } from "@/lib/api/with-auth";
import { resolveEvidenceUrl } from "@/lib/storage/scoped-evidence";
import { enforceBranchScope, getAccessibleBranchIds } from "@/lib/branch-scope";
import { isApiError } from "@/lib/api/error";
import { WorkflowExecutionService } from "@/lib/services/workflow-execution-service";
import { NotificationDispatcher } from "@/lib/services/notification-dispatcher";
import type { Role } from "@/lib/permissions";

const READ_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR", "READONLY"]);
const WRITE_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"]);

const reviewVerificationSchema = z.object({
    stepId: z.string().uuid("stepId inválido"),
    action: z.enum(["APPROVE", "REQUEST_NEW_PHOTO"]),
    reason: z.string().max(500).optional(),
});

/**
 * GET /api/dashboard/ai-verifications
 * 
 * Fetch AI verification records for dashboard display, scoped to authenticated tenant
 */
export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
    try {
        const userRole = auth.user.role as Role;
        if (!READ_ROLES.has(userRole)) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const searchParams = req.nextUrl.searchParams;
        const status = searchParams.get('status');
        const limit = parseInt(searchParams.get('limit') || '50');
        const requestedBranchId = searchParams.get('branchId');
        const assigneeId = searchParams.get('assigneeId');

        // Get branches belonging to this tenant
        const tenantBranches = await db
            .select({ id: branches.id })
            .from(branches)
            .where(eq(branches.companyId, auth.tenantId));

        const tenantBranchIds = tenantBranches.map(b => b.id);
        const accessibleBranchIds = getAccessibleBranchIds(userRole, auth.branchId, tenantBranchIds);
        const effectiveBranchId = enforceBranchScope(
            userRole,
            auth.branchId,
            requestedBranchId && requestedBranchId !== 'all' ? requestedBranchId : null
        );

        if (effectiveBranchId && !accessibleBranchIds.includes(effectiveBranchId)) {
            return NextResponse.json({ error: "Forbidden: branch outside your scope" }, { status: 403 });
        }

        const targetBranchIds = effectiveBranchId ? [effectiveBranchId] : accessibleBranchIds;
        if (targetBranchIds.length === 0) {
            return NextResponse.json({ success: true, data: [], count: 0 });
        }

        // Build where conditions — always scoped to accessible tenant branches
        const conditions = [
            sql`${workflowInstanceSteps.aiAnalysis} IS NOT NULL`,
            inArray(workflowInstances.branchId, targetBranchIds as any)
        ];

        if (status) {
            if (status === 'success') {
                conditions.push(eq(workflowInstanceSteps.status, 'COMPLETED'));
            } else if (status === 'failed' || status === 'escalated') {
                conditions.push(eq(workflowInstanceSteps.status, 'FAILED'));
            } else if (status === 'pending' || status === 'analyzing') {
                conditions.push(eq(workflowInstanceSteps.status, 'PENDING'));
            }
        }

        if (assigneeId) {
            conditions.push(eq(workflowInstances.assigneeId, assigneeId));
        }

        // Query verifications with joins
        const verifications = await db
            .select({
                id: workflowInstanceSteps.id,
                instanceId: workflowInstanceSteps.instanceId,
                stepId: workflowInstanceSteps.id,
                status: workflowInstanceSteps.status,
                aiAnalysis: workflowInstanceSteps.aiAnalysis,
                evidenceUrl: workflowInstanceSteps.evidenceUrl,
                completedAt: workflowInstanceSteps.completedAt,
                workflowName: workflowTemplates.name,
                assigneeName: users.name,
                branchName: branches.name,
                branchId: workflowInstances.branchId
            })
            .from(workflowInstanceSteps)
            .innerJoin(workflowInstances, eq(workflowInstanceSteps.instanceId, workflowInstances.id))
            .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, workflowTemplates.id))
            .leftJoin(users, eq(workflowInstances.assigneeId, users.id))
            .leftJoin(branches, eq(workflowInstances.branchId, branches.id))
            .where(and(...conditions))
            .orderBy(desc(workflowInstanceSteps.completedAt))
            .limit(limit);

        // Transform data for frontend. Evidencias nuevas = key R2 → presigned
        // (legacy http pasa tal cual). Este endpoint ya está scopeado a tenant.
        const transformedVerifications = await Promise.all(verifications.map(async (v) => {
            const aiAnalysis = v.aiAnalysis as Record<string, unknown>;
            
            let processedStatus: 'pending' | 'analyzing' | 'success' | 'failed' | 'escalated' = 'pending';
            
            if (v.status === 'COMPLETED' && aiAnalysis?.passed) {
                processedStatus = 'success';
            } else if (v.status === 'FAILED') {
                processedStatus = (aiAnalysis?.escalated as boolean) ? 'escalated' : 'failed';
            } else if (v.status === 'PENDING' && aiAnalysis) {
                processedStatus = 'analyzing';
            }

            return {
                id: (aiAnalysis?.verificationId as string) || v.id,
                workflowName: v.workflowName,
                instanceId: v.instanceId,
                stepId: v.stepId,
                status: processedStatus,
                confidence: aiAnalysis?.confidence as number | undefined,
                reason: aiAnalysis?.reason as string | undefined,
                provider: aiAnalysis?.provider as string | undefined,
                timestamp: (aiAnalysis?.timestamp as string) || v.completedAt,
                requiresManualReview: aiAnalysis?.requiresManualReview as boolean | undefined,
                escalated: aiAnalysis?.escalated as boolean | undefined,
                photoUrl: await resolveEvidenceUrl(v.evidenceUrl),
                assignee: v.assigneeName,
                branch: v.branchName
            };
        }));

        return NextResponse.json({
            success: true,
            data: transformedVerifications,
            count: transformedVerifications.length
        });

    } catch (error: unknown) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error('[API] Error fetching AI verifications:', errorMessage);
        return NextResponse.json(
            { error: `Failed to fetch verifications: ${errorMessage}` },
            { status: 500 }
        );
    }
});

/**
 * PATCH /api/dashboard/ai-verifications
 * Persists manual approval or retake photo request for an AI verification step.
 */
export const PATCH = withTenantAuth(async (req: NextRequest, { auth }) => {
    try {
        const userRole = auth.user.role as Role;
        if (!WRITE_ROLES.has(userRole)) {
            return NextResponse.json({ error: "No tienes permisos para resolver verificaciones IA." }, { status: 403 });
        }

        const body = await req.json();
        const parsed = reviewVerificationSchema.parse(body);

        const [row] = await db
            .select({
                stepId: workflowInstanceSteps.id,
                instanceId: workflowInstanceSteps.instanceId,
                aiAnalysis: workflowInstanceSteps.aiAnalysis,
                branchId: workflowInstances.branchId,
                assigneeId: workflowInstances.assigneeId,
                companyId: branches.companyId,
                workflowName: workflowTemplates.name,
            })
            .from(workflowInstanceSteps)
            .innerJoin(workflowInstances, eq(workflowInstanceSteps.instanceId, workflowInstances.id))
            .innerJoin(branches, eq(workflowInstances.branchId, branches.id))
            .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, workflowTemplates.id))
            .where(
                and(
                    eq(workflowInstanceSteps.id, parsed.stepId),
                    eq(branches.companyId, auth.tenantId)
                )
            )
            .limit(1);

        if (!row) {
            return NextResponse.json({ error: "Verificación no encontrada." }, { status: 404 });
        }

        const effectiveBranchId = enforceBranchScope(userRole, auth.branchId, row.branchId);
        if (effectiveBranchId && row.branchId && effectiveBranchId !== row.branchId) {
            return NextResponse.json({ error: "No tienes acceso a verificaciones de otra sucursal." }, { status: 403 });
        }

        const prevAnalysis = (row.aiAnalysis as Record<string, unknown>) || {};
        const now = new Date();

        if (parsed.action === "APPROVE") {
            const updatedAnalysis = {
                ...prevAnalysis,
                passed: true,
                requiresManualReview: false,
                escalated: false,
                manuallyApprovedBy: auth.user.id,
                manuallyApprovedAt: now.toISOString(),
                reason: parsed.reason || prevAnalysis.reason || "Aprobada manualmente por supervisor.",
            };

            await db
                .update(workflowInstanceSteps)
                .set({
                    status: "COMPLETED",
                    completedAt: now,
                    completedBy: auth.user.id,
                    aiAnalysis: updatedAnalysis,
                })
                .where(eq(workflowInstanceSteps.id, row.stepId));

            await WorkflowExecutionService.recalculateProgress(row.instanceId, auth.user.id);

            return NextResponse.json({
                success: true,
                action: "APPROVE",
                stepId: row.stepId,
                status: "success",
            });
        }

        // REQUEST_NEW_PHOTO
        const updatedAnalysis = {
            ...prevAnalysis,
            passed: false,
            requiresManualReview: true,
            retakeRequestedBy: auth.user.id,
            retakeRequestedAt: now.toISOString(),
            retakeReason: parsed.reason || "Supervisor solicitó recapturar la evidencia fotográfica.",
        };

        await db
            .update(workflowInstanceSteps)
            .set({
                status: "PENDING",
                aiAnalysis: updatedAnalysis,
            })
            .where(eq(workflowInstanceSteps.id, row.stepId));

        if (row.assigneeId) {
            try {
                await NotificationDispatcher.sendNotification({
                    userId: row.assigneeId,
                    title: "Nueva foto requerida",
                    message: `Tu supervisor solicitó una nueva foto de evidencia para "${row.workflowName}".`,
                    type: "warning",
                    eventType: "workflow_assignment",
                    actionUrl: `/dashboard/workflows/${row.instanceId}`,
                    actionLabel: "Subir evidencia",
                });
            } catch (notifyErr) {
                console.error("[AI Verifications] Failed to notify assignee:", notifyErr);
            }
        }

        return NextResponse.json({
            success: true,
            action: "REQUEST_NEW_PHOTO",
            stepId: row.stepId,
            status: "pending",
        });
    } catch (error: unknown) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        if (error instanceof z.ZodError) {
            return NextResponse.json({ error: error.issues[0]?.message || "Payload inválido" }, { status: 400 });
        }
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error('[API] Error updating AI verification:', errorMessage);
        return NextResponse.json(
            { error: `Failed to update verification: ${errorMessage}` },
            { status: 500 }
        );
    }
});
