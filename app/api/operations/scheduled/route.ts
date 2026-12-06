import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { workflowAssignments, workflowInstances, workflowTemplates, users, branches } from '@/lib/db/schema';
import { eq, and, gte, lte, asc, isNotNull, sql } from 'drizzle-orm';
import { apiResponse } from '@/lib/api/response';
import { withTenantAuth } from '@/lib/api/with-auth';
import { assertBranchOfCompany, resolveBranchScope } from '@/lib/branch-scope';

/**
 * GET /api/operations/scheduled
 * List scheduled workflow assignments for operations dashboard
 */
export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
    const { searchParams } = new URL(request.url);
    const rawBranchId = searchParams.get('branchId');
    const requestedBranchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : null;
    const parsedLimit = parseInt(searchParams.get('limit') || '20', 10);
    const limit = Number.isFinite(parsedLimit) ? Math.min(100, Math.max(1, parsedLimit)) : 20;

    const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
    if (scope.kind === 'NONE') {
        return apiResponse([]);
    }

    // Get assignments that are scheduled (have scheduleId) and upcoming
    const today = new Date();
    const nextWeek = new Date();
    nextWeek.setDate(today.getDate() + 7);

    const conditions = [
        eq(workflowTemplates.companyId, auth.tenantId),
        isNotNull(workflowAssignments.scheduleId),
        gte(workflowAssignments.dueDate, today),
        lte(workflowAssignments.dueDate, nextWeek),
    ];

    if (scope.kind === 'BRANCH') {
        await assertBranchOfCompany(auth.tenantId, scope.branchId);
        conditions.push(eq(workflowInstances.branchId, scope.branchId));
    }

    const scheduledAssignments = await db
        .select({
            id: workflowAssignments.id,
            status: workflowAssignments.status,
            dueDate: workflowAssignments.dueDate,
            priority: workflowAssignments.priority,
            assignmentType: workflowAssignments.assignmentType,
            instanceId: workflowAssignments.instanceId,
            templateName: workflowTemplates.name,
            templateId: workflowTemplates.id,
            branchName: branches.name,
            assigneeName: users.name,
            assigneeId: users.id,
            createdAt: workflowAssignments.createdAt,
        })
        .from(workflowAssignments)
        .innerJoin(workflowInstances, eq(workflowAssignments.instanceId, workflowInstances.id))
        .innerJoin(workflowTemplates, eq(workflowInstances.workflowTemplateId, sql`cast(${workflowTemplates.id} as text)`))
        .leftJoin(branches, eq(workflowInstances.branchId, branches.id))
        .leftJoin(users, eq(workflowAssignments.assignedTo, users.id))
        .where(and(...conditions))
        .orderBy(asc(workflowAssignments.dueDate))
        .limit(limit);

    return apiResponse(scheduledAssignments);
});