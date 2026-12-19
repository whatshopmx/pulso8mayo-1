import { NextRequest } from 'next/server';
import { WorkflowScheduleService } from '@/lib/services/workflow-schedule-service';
import { updateScheduleSchema } from '@/lib/validations/workflow-scheduling';
import { apiResponse, apiError } from '@/lib/api/response';
import { isApiError } from '@/lib/api/error';
import {
    assertAssigneeAutorizado,
    assertBranchDestino,
    requireExecutionAccess,
} from '@/lib/workflows/execution-access';

/**
 * GET /api/workflows/schedules/[id]
 * Get a specific schedule by ID
 */
export async function GET(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const actor = await requireExecutionAccess('read');

        const { id } = await params;
        const schedule = await WorkflowScheduleService.getScheduleById(id);

        if (!schedule) {
            return apiError('Schedule not found', 404);
        }

        await assertBranchDestino(actor, schedule.branchId);

        return apiResponse(schedule);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error fetching schedule:', error);
        return apiError('Failed to fetch schedule', 500);
    }
}

/**
 * PATCH /api/workflows/schedules/[id]
 * Update a schedule
 */
export async function PATCH(
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        // Managing schedules requires workflow creation/management capability, not just step execution (`update`).
        const actor = await requireExecutionAccess('create');

        let body: unknown;
        try {
            body = await request.json();
        } catch {
            return apiError('Invalid JSON body', 400);
        }

        const { id } = await params;

        // Validate input
        const validated = updateScheduleSchema.safeParse(body);
        if (!validated.success) {
            return apiError('Validation failed', 400, validated.error.issues);
        }

        const existing = await WorkflowScheduleService.getScheduleById(id);
        if (!existing) {
            return apiError('Schedule not found', 404);
        }

        await assertBranchDestino(actor, existing.branchId);

        if (validated.data.assignedUserId) {
            await assertAssigneeAutorizado(actor, validated.data.assignedUserId);
        }

        // Convert date strings to Date objects if present
        const data = {
            ...validated.data,
            startDate: validated.data.startDate ? new Date(validated.data.startDate) : undefined,
            endDate: validated.data.endDate ? new Date(validated.data.endDate) : undefined,
        };

        const schedule = await WorkflowScheduleService.updateSchedule(id, data);

        if (!schedule) {
            return apiError('Schedule not found', 404);
        }

        return apiResponse(schedule);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error updating schedule:', error);
        return apiError('Failed to update schedule', 500);
    }
}

/**
 * DELETE /api/workflows/schedules/[id]
 * Delete a schedule
 */
export async function DELETE(
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const actor = await requireExecutionAccess('delete');

        const { id } = await params;
        const existing = await WorkflowScheduleService.getScheduleById(id);
        if (!existing) {
            return apiError('Schedule not found', 404);
        }

        await assertBranchDestino(actor, existing.branchId);

        await WorkflowScheduleService.deleteSchedule(id);

        return apiResponse({ success: true, message: 'Schedule deleted' });

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error deleting schedule:', error);
        return apiError('Failed to delete schedule', 500);
    }
}
