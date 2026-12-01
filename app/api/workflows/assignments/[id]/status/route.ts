import { NextRequest } from 'next/server';
import { requireExecutionAccess, assertExecutionInScope } from '@/lib/workflows/execution-access';
import { ApiError } from '@/lib/api/error';
import { WorkflowAssignmentService } from '@/lib/services/workflow-assignment-service';
import { updateAssignmentStatusSchema } from '@/lib/validations/workflow-scheduling';
import { apiResponse, apiError, ApiHandler } from '@/lib/api/response';

/**
 * PATCH /api/workflows/assignments/[id]/status
 * Update assignment status
 */
export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const actor = await requireExecutionAccess('update');

        const body = await request.json();
        const { id } = await params;

        // Validate input
        const validated = updateAssignmentStatusSchema.safeParse(body);
        if (!validated.success) {
            return apiError('Validation failed', 400, validated.error.issues);
        }

        const current = await WorkflowAssignmentService.getAssignmentById(id);
        if (!current?.instance) return apiError('Assignment not found', 404);
        await assertExecutionInScope(actor, current.instance);
        if (actor.role === 'EMPLEADO' && current.assignment.assignedTo !== actor.userId) {
            throw ApiError.forbidden('No tienes asignada esta tarea.');
        }
        if (validated.data.status === 'COMPLETED' && current.instance.status !== 'COMPLETED') {
            return apiError('Completa los pasos de la ejecución antes de cerrar la asignación.', 409);
        }
        if (current.instance.status === 'COMPLETED' && validated.data.status !== 'COMPLETED') {
            return apiError('La ejecución ya está completada.', 409);
        }

        const assignment = await WorkflowAssignmentService.updateAssignmentStatus(
            id,
            validated.data.status
        );

        if (!assignment) {
            return apiError('Assignment not found', 404);
        }

        return apiResponse(assignment);

    } catch (error) {
        return ApiHandler.error(error);
    }
}
