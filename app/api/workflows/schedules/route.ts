import { NextRequest } from 'next/server';
import { and, eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { workflowTemplates } from '@/lib/db/schema';
import { WorkflowScheduleService } from '@/lib/services/workflow-schedule-service';
import { createScheduleSchema, scheduleFiltersSchema } from '@/lib/validations/workflow-scheduling';
import { apiResponse, apiError } from '@/lib/api/response';
import { isApiError } from '@/lib/api/error';
import {
    assertAssigneeAutorizado,
    assertBranchDestino,
    requireExecutionAccess,
} from '@/lib/workflows/execution-access';

/**
 * GET /api/workflows/schedules
 * List schedules for a branch with optional filters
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

        // Un parámetro ausente no es un filtro nulo: se omite para que el
        // schema `.optional()` lo acepte y la lista cargue sin filtros.
        const filters: Record<string, unknown> = {};

        const isActiveParam = searchParams.get('isActive');
        if (isActiveParam !== null) {
            // Un valor distinto de true/false se pasa tal cual para que el
            // schema lo rechace con detalle en vez de ignorarlo en silencio.
            filters.isActive = isActiveParam === 'true' ? true : isActiveParam === 'false' ? false : isActiveParam;
        }

        const frequencyParam = searchParams.get('frequency');
        if (frequencyParam !== null) {
            filters.frequency = frequencyParam;
        }

        const assignmentTypeParam = searchParams.get('assignmentType');
        if (assignmentTypeParam !== null) {
            filters.assignmentType = assignmentTypeParam;
        }

        // Validate filters
        const validatedFilters = scheduleFiltersSchema.safeParse(filters);
        if (!validatedFilters.success) {
            return apiError('Invalid filters', 400, validatedFilters.error.issues);
        }

        const schedules = await WorkflowScheduleService.getSchedules(branchId, validatedFilters.data);

        return apiResponse(schedules);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error fetching schedules:', error);
        return apiError('Failed to fetch schedules', 500);
    }
}

/**
 * POST /api/workflows/schedules
 * Create a new schedule
 */
export async function POST(request: NextRequest) {
    try {
        const actor = await requireExecutionAccess('create');

        let body: unknown;
        try {
            body = await request.json();
        } catch {
            return apiError('Invalid JSON body', 400);
        }

        // Validate input
        const validated = createScheduleSchema.safeParse(body);
        if (!validated.success) {
            return apiError('Validation failed', 400, validated.error.issues);
        }

        await assertBranchDestino(actor, validated.data.branchId);

        const [template] = await db
            .select({ id: workflowTemplates.id })
            .from(workflowTemplates)
            .where(
                and(
                    eq(workflowTemplates.id, validated.data.templateId),
                    eq(workflowTemplates.companyId, actor.companyId),
                ),
            )
            .limit(1);

        if (!template) {
            return apiError('Template not found', 404);
        }

        if (validated.data.assignedUserId) {
            await assertAssigneeAutorizado(actor, validated.data.assignedUserId);
        }

        // Convert date strings to Date objects
        const data = {
            ...validated.data,
            startDate: new Date(validated.data.startDate),
            endDate: validated.data.endDate ? new Date(validated.data.endDate) : undefined,
            createdBy: actor.userId,
        };

        const schedule = await WorkflowScheduleService.createSchedule(data);

        return apiResponse(schedule, 201);

    } catch (error) {
        if (isApiError(error)) {
            return apiError(error.message, error.statusCode, error.details);
        }
        console.error('Error creating schedule:', error);
        return apiError('Failed to create schedule', 500);
    }
}
