import { NextRequest } from 'next/server';
import { WorkflowScheduleService } from '@/lib/services/workflow-schedule-service';
import { apiResponse, apiError } from '@/lib/api/response';
import { isApiError } from '@/lib/api/error';
import { assertBranchDestino, requireExecutionAccess } from '@/lib/workflows/execution-access';

/**
 * GET /api/workflows/schedules/stats
 * Get schedule statistics for a branch
 */
export async function GET(request: NextRequest) {
    try {
        const actor = await requireExecutionAccess('read');

        const { searchParams } = new URL(request.url);
        const branchId = searchParams.get('branchId');

        if (!branchId) {
            return apiError('branchId is required', 400);
        }

        await assertBranchDestino(actor, branchId);

        const stats = await WorkflowScheduleService.getScheduleStats(branchId);

        return apiResponse(stats);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error fetching schedule stats:', error);
        return apiError('Failed to fetch schedule stats', 500);
    }
}
