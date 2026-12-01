import { NextRequest } from 'next/server';
import { requireAssignmentQueryAccess } from '@/lib/workflows/assignment-access';
import { WorkflowAssignmentService } from '@/lib/services/workflow-assignment-service';
import { apiResponse, ApiHandler } from '@/lib/api/response';

/**
 * GET /api/workflows/assignments/stats
 * Get assignment statistics for current user or specified user
 */
export async function GET(request: NextRequest) {
    try {
        const { searchParams } = new URL(request.url);
        const { actor, userId, branchId } = await requireAssignmentQueryAccess(searchParams);

        // If branchId is provided, get branch stats
        if (branchId) {
            // A user selector never broadens into a branch aggregate.
            const stats = searchParams.has('userId')
                ? await WorkflowAssignmentService.getAssignmentStats(userId, actor)
                : await WorkflowAssignmentService.getBranchAssignmentStats(branchId, actor);
            return apiResponse(stats);
        }

        // Otherwise get user stats
        const stats = await WorkflowAssignmentService.getAssignmentStats(userId, actor);

        return apiResponse(stats);

    } catch (error) {
        return ApiHandler.error(error);
    }
}
