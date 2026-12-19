import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { incidents, branches } from '@/lib/db/schema';
import { eq, and, desc, inArray } from 'drizzle-orm';
import { withTenantAuth } from '@/lib/api/with-auth';
import { incidentBranchScope } from '@/lib/api/incident-access';
import { hasPermission, type Role } from '@/lib/permissions';

/**
 * GET /api/incidents
 * List incidents scoped to the authenticated tenant and branch scope
 */
export const GET = withTenantAuth(async (request: NextRequest, { auth }) => {
    try {
        const { searchParams } = new URL(request.url);

        const branchId = searchParams.get('branchId');
        const status = searchParams.get('status');
        const severity = searchParams.get('severity');
        const limit = parseInt(searchParams.get('limit') || '50');
        const offset = parseInt(searchParams.get('offset') || '0');

        const scope = incidentBranchScope(auth.user.role as Role, auth.branchId);
        if (scope.kind === 'NONE') {
            return NextResponse.json({ incidents: [], total: 0, limit, offset });
        }

        // Get branches belonging to this tenant
        const tenantBranches = await db
            .select({ id: branches.id })
            .from(branches)
            .where(eq(branches.companyId, auth.tenantId));

        const tenantBranchIds = tenantBranches.map(b => b.id);

        if (tenantBranchIds.length === 0) {
            return NextResponse.json({ incidents: [], total: 0, limit, offset });
        }

        // Build query conditions — always scoped to tenant's branches
        const conditions = [inArray(incidents.branchId, tenantBranchIds as never)];

        if (scope.kind === 'BRANCH') {
            if (branchId && branchId !== 'all' && branchId !== scope.branchId) {
                return NextResponse.json({ error: 'Branch outside your scope' }, { status: 403 });
            }
            if (!tenantBranchIds.includes(scope.branchId)) {
                return NextResponse.json({ incidents: [], total: 0, limit, offset });
            }
            conditions.push(eq(incidents.branchId, scope.branchId));
        } else if (branchId && branchId !== 'all') {
            // Also check that requested branch belongs to tenant
            if (!tenantBranchIds.includes(branchId)) {
                return NextResponse.json({ error: 'Branch not found' }, { status: 404 });
            }
            conditions.push(eq(incidents.branchId, branchId));
        }

        if (status) {
            conditions.push(eq(incidents.status, status as never));
        }

        if (severity) {
            conditions.push(eq(incidents.severity, severity as never));
        }

        // Query incidents
        const query = db
            .select()
            .from(incidents)
            .orderBy(desc(incidents.createdAt))
            .limit(limit)
            .offset(offset);

        if (conditions.length > 0) {
            query.where(and(...conditions));
        }

        const results = await query;

        return NextResponse.json({
            incidents: results,
            total: results.length,
            limit,
            offset,
        });
    } catch (error) {
        console.error('[API] Error fetching incidents:', error);
        return NextResponse.json(
            { error: 'Failed to fetch incidents' },
            { status: 500 }
        );
    }
});

/**
 * POST /api/incidents
 * Create incident manually (for testing or manual reporting)
 */
export const POST = withTenantAuth(async (request: NextRequest, { auth }) => {
    try {
        if (!hasPermission(auth.user.role as Role, 'incidents', 'create')) {
            return NextResponse.json(
                { error: 'No tienes permiso para crear incidentes' },
                { status: 403 }
            );
        }

        let body: Record<string, unknown>;
        try {
            body = (await request.json()) as Record<string, unknown>;
        } catch {
            return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
        }

        const {
            workflowInstanceId: instanceId,
            stepId,
            branchId,
            severity,
            title,
            description,
        } = body as {
            workflowInstanceId?: string;
            stepId?: string;
            branchId?: string;
            severity?: string;
            title?: string;
            description?: string;
        };

        // Validate required fields
        if (!instanceId || !branchId || !severity || !title) {
            return NextResponse.json(
                { error: 'Missing required fields' },
                { status: 400 }
            );
        }

        const [branch] = await db
            .select({ id: branches.id })
            .from(branches)
            .where(and(eq(branches.id, branchId), eq(branches.companyId, auth.tenantId)))
            .limit(1);

        if (!branch) {
            return NextResponse.json({ error: 'Branch not found' }, { status: 404 });
        }

        const scope = incidentBranchScope(auth.user.role as Role, auth.branchId);
        if (scope.kind === 'NONE' || (scope.kind === 'BRANCH' && scope.branchId !== branchId)) {
            return NextResponse.json(
                { error: 'No puedes crear incidentes en otra sucursal' },
                { status: 403 }
            );
        }

        // Create incident — detectedBy always from session
        const [incident] = await db
            .insert(incidents)
            .values({
                instanceId,
                stepId,
                branchId,
                severity: severity as never,
                status: 'DETECTED',
                title,
                description,
                detectedBy: auth.user.id,
            })
            .returning();

        return NextResponse.json({ incident }, { status: 201 });
    } catch (error) {
        console.error('[API] Error creating incident:', error);
        return NextResponse.json(
            { error: 'Failed to create incident' },
            { status: 500 }
        );
    }
});
