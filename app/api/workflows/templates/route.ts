import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { workflowTemplates } from '@/lib/db/schema';
import { eq, and, or, desc } from 'drizzle-orm';
import { isApiError } from '@/lib/api/error';
import { PlaybookService } from '@/lib/services/playbook-service';
import { requireTemplateAccess } from '@/lib/workflows/template-access';

export async function GET(request: NextRequest) {
    try {
        const actor = await requireTemplateAccess('read');

        const { searchParams } = new URL(request.url);
        const onboarding = searchParams.get('onboarding') === 'true';
        // Alcance de playbooks corporativos: si se pide el catálogo de una
        // sucursal concreta, se ocultan los playbooks publicados solo en otras.
        // Un playbook 'company' SIN publicaciones aplica a todo el grupo.
        const branchId = searchParams.get('branchId');

        let query = db.select()
            .from(workflowTemplates)
            .where(eq(workflowTemplates.companyId, actor.companyId))
            .orderBy(desc(workflowTemplates.updatedAt));

        if (onboarding) {
            query = db.select()
                .from(workflowTemplates)
                .where(
                    and(
                        eq(workflowTemplates.companyId, actor.companyId),
                        or(
                            eq(workflowTemplates.category, 'ONBOARDING'),
                            eq(workflowTemplates.category, 'RECURSOS_HUMANOS')
                        )
                    )
                )
                .orderBy(desc(workflowTemplates.updatedAt));
        }

        let templates = await query;

        if (branchId) {
            const { hiddenTemplateIds } = await PlaybookService.getRestrictedTemplateIds(
                actor.companyId,
                branchId
            );
            if (hiddenTemplateIds.length > 0) {
                const hidden = new Set(hiddenTemplateIds);
                templates = templates.filter((t) => !hidden.has(t.id));
            }
        }

        return NextResponse.json({
            data: templates,
            count: templates.length
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error fetching templates:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}

export async function POST(request: NextRequest) {
    try {
        const actor = await requireTemplateAccess('create');

        let rawBody: unknown;
        try {
            rawBody = await request.json();
        } catch {
            return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
        }
        if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
            return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
        }

        const {
            name,
            description,
            category,
            steps,
            aiConfig,
            complianceConfig,
            completionActions,
            tags,
            duracionEstimada,
        } = rawBody as Record<string, unknown>;

        const normalizedName = typeof name === 'string' ? name.trim() : '';
        const normalizedCategory = typeof category === 'string' ? category.trim() : '';

        if (!normalizedName || !normalizedCategory) {
            return NextResponse.json(
                { error: 'Name and category are required' },
                { status: 400 }
            );
        }

        const newTemplate = await db.insert(workflowTemplates).values({
            name: normalizedName,
            description: typeof description === 'string' ? description : '',
            category: normalizedCategory.toUpperCase(),
            steps: Array.isArray(steps) ? steps : [],
            companyId: actor.companyId,
            aiConfig: (aiConfig as typeof workflowTemplates.$inferInsert.aiConfig) || null,
            complianceConfig: (complianceConfig as typeof workflowTemplates.$inferInsert.complianceConfig) || null,
            completionActions: (Array.isArray(completionActions) ? completionActions : []) as typeof workflowTemplates.$inferInsert.completionActions,
            tags: (Array.isArray(tags) ? tags : []) as typeof workflowTemplates.$inferInsert.tags,
            duracionEstimada: typeof duracionEstimada === 'string' ? duracionEstimada : null,
            createdAt: new Date(),
            updatedAt: new Date()
        }).returning();

        return NextResponse.json(
            {
                data: newTemplate[0],
                message: 'Template created successfully'
            },
            { status: 201 }
        );
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error creating template:', error);
        return NextResponse.json(
            { error: 'Internal server error' },
            { status: 500 }
        );
    }
}
