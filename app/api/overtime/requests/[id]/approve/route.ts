import { NextRequest, NextResponse } from 'next/server';
import { assertFunctionalPermission, requireTenantAuth } from '@/lib/api/with-auth';
import { isApiError } from '@/lib/api/error';
import { db } from '@/lib/db';
import { branches, shiftApprovals, shiftSessions } from '@/lib/db/schema';
import { eq, and, gte, lte, desc, inArray, sql } from 'drizzle-orm';
import { enforceBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';

/**
 * POST /api/overtime/requests/[id]/approve
 * Approve an overtime request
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
            'No tienes permisos para aprobar solicitudes de horas extra.',
        );

        const body = await req.json();
        const { comment } = body;
        
        const requestId = (await params).id;

        // Verify branch scope before approving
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
                { error: 'No puedes aprobar tu propia solicitud de horas extra' },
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
                { error: 'No tienes permiso para aprobar horas extra de otra sucursal' },
                { status: 403 }
            );
        }

        const updated = await db.transaction(async (tx) => {
            // Update request to approved
            const [approved] = await tx
                .update(shiftApprovals)
                .set({
                    status: 'APPROVED',
                    approvedBy: authCtx.user.id,
                    approvedAt: new Date(),
                    rejectionReason: comment || null,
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

            if (!approved) return null;

            // Synchronize approved overtimeMinutes onto the corresponding shiftSession
            const approvedMinutes = Number(approved.overtimeMinutes ?? approved.durationMinutes ?? 0);
            if (approvedMinutes > 0 && approved.requestedFor) {
                const refDate = approved.startTime ? new Date(approved.startTime) : new Date();
                const windowStart = new Date(refDate.getTime() - 18 * 60 * 60 * 1000);
                const windowEnd = new Date(refDate.getTime() + 18 * 60 * 60 * 1000);

                const [matchingSession] = await tx
                    .select({ id: shiftSessions.id })
                    .from(shiftSessions)
                    .where(
                        and(
                            inArray(shiftSessions.branchId, tx.select({ id: branches.id }).from(branches).where(eq(branches.companyId, authCtx.tenantId))),
                            eq(shiftSessions.userId, approved.requestedFor),
                            ...(approved.branchId ? [eq(shiftSessions.branchId, approved.branchId)] : []),
                            gte(shiftSessions.startedAt, windowStart),
                            lte(shiftSessions.startedAt, windowEnd)
                        )
                    )
                    .orderBy(desc(shiftSessions.startedAt))
                    .limit(1);

                if (matchingSession) {
                    await tx
                        .update(shiftSessions)
                        .set({
                            overtimeMinutes: sql`coalesce(${shiftSessions.overtimeMinutes}, 0) + ${approvedMinutes}`,
                        })
                        .where(eq(shiftSessions.id, matchingSession.id));
                }
            }

            return approved;
        });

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
        console.error('Error approving overtime request:', error);
        return NextResponse.json(
            { error: 'Error al aprobar solicitud' },
            { status: 500 }
        );
    }
}
