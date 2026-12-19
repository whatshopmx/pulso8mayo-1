import { NextRequest } from 'next/server';
import { WorkflowAssignmentService } from '@/lib/services/workflow-assignment-service';
import { reassignWorkflowSchema } from '@/lib/validations/workflow-scheduling';
import { apiResponse, apiError } from '@/lib/api/response';
import { isApiError } from '@/lib/api/error';
import {
    assertAssigneeAutorizado,
    assertExecutionInScope,
    requireExecutionAccess,
} from '@/lib/workflows/execution-access';

/**
 * POST /api/workflows/assignments/[id]/reassign
 * Reassign workflow to a different user
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const actor = await requireExecutionAccess('create');

        let body: unknown;
        try {
            body = await request.json();
        } catch {
            return apiError('Invalid JSON body', 400);
        }

        const { id } = await params;

        // Validate input
        const validated = reassignWorkflowSchema.safeParse(body);
        if (!validated.success) {
            return apiError('Validation failed', 400, validated.error.issues);
        }

        const current = await WorkflowAssignmentService.getAssignmentById(id);
        if (!current?.instance) {
            return apiError('Assignment not found', 404);
        }

        await assertExecutionInScope(actor, current.instance);
        await assertAssigneeAutorizado(actor, validated.data.newUserId);

        const assignment = await WorkflowAssignmentService.reassignWorkflow(
            id,
            validated.data.newUserId,
            actor.userId
        );

        if (!assignment) {
            return apiError('Assignment not found', 404);
        }

        return apiResponse(assignment);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error reassigning workflow:', error);
        return apiError('Failed to reassign workflow', 500);
    }
}
