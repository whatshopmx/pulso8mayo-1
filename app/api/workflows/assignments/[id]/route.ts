import { NextRequest } from 'next/server';
import { WorkflowAssignmentService } from '@/lib/services/workflow-assignment-service';
import { apiResponse, apiError } from '@/lib/api/response';
import { ApiError, isApiError } from '@/lib/api/error';
import { assertExecutionInScope, requireExecutionAccess } from '@/lib/workflows/execution-access';

/**
 * GET /api/workflows/assignments/[id]
 * Get a specific assignment by ID
 */
export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const actor = await requireExecutionAccess('read');

        const { id } = await params;
        const assignment = await WorkflowAssignmentService.getAssignmentById(id);

        if (!assignment?.instance) {
            return apiError('Assignment not found', 404);
        }

        await assertExecutionInScope(actor, assignment.instance);

        if (actor.role === 'EMPLEADO' && assignment.assignment.assignedTo !== actor.userId) {
            throw ApiError.forbidden('No tienes asignada esta tarea.');
        }

        return apiResponse(assignment);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error fetching assignment:', error);
        return apiError('Failed to fetch assignment', 500);
    }
}
