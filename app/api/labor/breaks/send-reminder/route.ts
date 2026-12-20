import { NextRequest, NextResponse } from 'next/server';
import { assertFunctionalPermission, requireTenantAuth } from '@/lib/api/with-auth';
import { isApiError } from '@/lib/api/error';
import { db } from '@/lib/db';
import { branches, breakReminderLogs, shiftSessions } from '@/lib/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { enforceBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';
import { NotificationDispatcher } from '@/lib/services/notification-dispatcher';

/**
 * POST /api/labor/breaks/send-reminder
 * Send WhatsApp break reminder to employee
 */
export async function POST(req: NextRequest) {
    try {
        const authCtx = await requireTenantAuth();
        assertFunctionalPermission(
            authCtx.user,
            'attendance',
            'update',
            'No tienes permisos para enviar recordatorios de descanso.',
        );

        const body = await req.json();
        const { userId, phone } = body;

        if (!userId || !phone) {
            return NextResponse.json(
                { error: 'userId y phone son requeridos' },
                { status: 400 }
            );
        }

        // Get user's active session strictly scoped to actor's company
        const activeSession = await db.query.shiftSessions.findFirst({
            where: and(
                eq(shiftSessions.userId, userId),
                eq(shiftSessions.status, 'ACTIVE'),
                inArray(
                    shiftSessions.branchId,
                    db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, authCtx.tenantId))
                )
            ),
        });

        if (!activeSession) {
            return NextResponse.json(
                { error: 'El empleado no tiene un turno activo' },
                { status: 400 }
            );
        }

        const effectiveBranchId = enforceBranchScope(
            authCtx.user.role as Role,
            authCtx.user.branchId,
            activeSession.branchId
        );
        if (activeSession.branchId && (!effectiveBranchId || effectiveBranchId !== activeSession.branchId)) {
            return NextResponse.json(
                { error: 'No tienes permiso para enviar recordatorios a empleados de otra sucursal' },
                { status: 403 }
            );
        }

        // Send WhatsApp reminder
        await NotificationDispatcher.sendNotification({
            userId,
            title: '⏰ Recordatorio de Descanso',
            message: `Has trabajado varias horas continuas. Es tiempo de tomar un descanso de al menos 30 minutos.\n\nEnvía "pausa" por WhatsApp para registrar tu break.`,
            type: 'warning',
            eventType: 'shift_reminder',
            actionUrl: `/dashboard/labor/breaks`,
            actionLabel: 'Ver Detalles',
            metadata: {
                hoursWorked: Math.round((activeSession.totalWorkMinutes || 0) / 60),
                branchName: activeSession.branchId,
            },
        });

        // Log the reminder
        await db.insert(breakReminderLogs).values({
            sessionId: activeSession.id,
            userId,
            branchId: activeSession.branchId,
            reminderType: 'BREAK_DUE',
            message: `Recordatorio manual enviado a ${userId}`,
            channel: 'WHATSAPP',
            triggeredAt: new Date(),
            sentAt: new Date(),
        });

        return NextResponse.json({
            success: true,
            message: 'Recordatorio enviado exitosamente',
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error sending break reminder:', error);
        return NextResponse.json(
            { error: 'Error al enviar recordatorio' },
            { status: 500 }
        );
    }
}
