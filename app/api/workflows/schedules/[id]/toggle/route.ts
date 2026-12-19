import { NextRequest } from 'next/server';
import { WorkflowScheduleService } from '@/lib/services/workflow-schedule-service';
import { apiResponse, apiError } from '@/lib/api/response';
import { isApiError } from '@/lib/api/error';
import { assertBranchDestino, requireExecutionAccess } from '@/lib/workflows/execution-access';

/**
 * POST /api/workflows/schedules/[id]/toggle
 * Toggle schedule active status
 */
export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const actor = await requireExecutionAccess('create');

        let body: { isActive?: unknown };
        try {
            body = (await request.json()) as { isActive?: unknown };
        } catch {
            return apiError('Invalid JSON body', 400);
        }

        const { isActive } = body;
        const { id } = await params;

        if (typeof isActive !== 'boolean') {
            return apiError('isActive must be a boolean', 400);
        }

        const existing = await WorkflowScheduleService.getScheduleById(id);
        if (!existing) {
            return apiError('Schedule not found', 404);
        }

        await assertBranchDestino(actor, existing.branchId);

        const schedule = await WorkflowScheduleService.toggleSchedule(id, isActive);

        if (!schedule) {
            return apiError('Schedule not found', 404);
        }

        return apiResponse(schedule);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error toggling schedule:', error);
        return apiError('Failed to toggle schedule', 500);
    }
}
