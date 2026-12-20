import { NextRequest, NextResponse } from 'next/server';
import { assertFunctionalPermission, requireTenantAuth } from '@/lib/api/with-auth';
import { isApiError } from '@/lib/api/error';
import { db } from '@/lib/db';
import { shiftApprovals } from '@/lib/db/schema';
import { eq, and } from 'drizzle-orm';
import { enforceBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';

/**
 * POST /api/overtime/requests/[id]/reject
 * Reject an overtime request
 */
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const authCtx = await requireTenantAuth();
        assertFunctionalPermission(
            authCtx.user,
            'attendance',
            'approve',
            'No tienes permisos para rechazar solicitudes de horas extra.',
        );

        const body = await req.json();
        const { reason } = body;

        if (!reason || reason.trim().length === 0) {
            return NextResponse.json(
                { error: 'La razón de rechazo es requerida' },
                { status: 400 }
            );
        }

        const requestId = (await params).id;

        const existingReq = await db.query.shiftApprovals.findFirst({
            where: and(
                eq(shiftApprovals.id, requestId),
                eq(shiftApprovals.companyId, authCtx.tenantId)
            ),
        });
        if (
            !existingReq ||
            existingReq.status !== 'PENDING' ||
            (existingReq.approvalType && existingReq.approvalType !== 'OVERTIME')
        ) {
            return NextResponse.json(
                { error: 'Solicitud no encontrada o ya procesada' },
                { status: 404 }
            );
        }

        if (
            existingReq.requestedFor === authCtx.user.id ||
            existingReq.requestedBy === authCtx.user.id
        ) {
            return NextResponse.json(
                { error: 'No puedes rechazar tu propia solicitud de horas extra' },
                { status: 403 }
            );
        }

        const effectiveBranchId = enforceBranchScope(
            authCtx.user.role as Role,
            authCtx.user.branchId,
            existingReq.branchId
        );
        if (existingReq.branchId && (!effectiveBranchId || effectiveBranchId !== existingReq.branchId)) {
            return NextResponse.json(
                { error: 'No tienes permiso para rechazar horas extra de otra sucursal' },
                { status: 403 }
            );
        }

        // Update request to rejected
        const [updated] = await db
            .update(shiftApprovals)
            .set({
                status: 'REJECTED',
                approvedBy: authCtx.user.id,
                approvedAt: new Date(),
                rejectionReason: reason,
                updatedAt: new Date(),
            })
            .where(
                and(
                    eq(shiftApprovals.id, requestId),
                    eq(shiftApprovals.companyId, authCtx.tenantId),
                    eq(shiftApprovals.status, 'PENDING')
                )
            )
            .returning();

        if (!updated) {
            return NextResponse.json(
                { error: 'Solicitud no encontrada o ya procesada' },
                { status: 404 }
            );
        }

        return NextResponse.json({
            success: true,
            request: updated,
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error rejecting overtime request:', error);
        return NextResponse.json(
            { error: 'Error al rechazar solicitud' },
            { status: 500 }
        );
    }
}
