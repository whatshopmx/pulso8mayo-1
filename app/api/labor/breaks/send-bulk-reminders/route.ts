import { NextRequest, NextResponse } from 'next/server';
import { assertFunctionalPermission, requireTenantAuth } from '@/lib/api/with-auth';
import { isApiError } from '@/lib/api/error';
import { db } from '@/lib/db';
import { branches, breakReminderLogs, shiftSessions, users } from '@/lib/db/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { assertBranchOfCompany, resolveBranchScope } from '@/lib/branch-scope';
import type { Role } from '@/lib/permissions';
import { NotificationDispatcher } from '@/lib/services/notification-dispatcher';

/**
 * POST /api/labor/breaks/send-bulk-reminders
 * Send WhatsApp break reminders to all employees with pending or overdue breaks
 */
export async function POST(req: NextRequest) {
    try {
        const authCtx = await requireTenantAuth();
        assertFunctionalPermission(
            authCtx.user,
            'attendance',
            'update',
            'No tienes permisos para enviar recordatorios masivos de descanso.',
        );

        const body = await req.json().catch(() => ({}));
        const rawBranchId = typeof body?.branchId === 'string' ? body.branchId : null;
        const requestedBranchId = rawBranchId && rawBranchId !== 'all' ? rawBranchId : null;

        const scope = resolveBranchScope(
            authCtx.user.role as Role,
            authCtx.user.branchId,
            requestedBranchId
        );
        if (scope.kind === 'NONE') {
            return NextResponse.json({
                success: true,
                message: 'No hay colaboradores con descanso pendiente en este momento.',
                remindedCount: 0,
            });
        }

        // Fetch active shift sessions strictly scoped to actor's company & branch
        const conditions = [eq(shiftSessions.status, 'ACTIVE')];
        if (scope.kind === 'BRANCH') {
            await assertBranchOfCompany(authCtx.tenantId, scope.branchId);
            conditions.push(eq(shiftSessions.branchId, scope.branchId));
        } else {
            conditions.push(
                inArray(
                    shiftSessions.branchId,
                    db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, authCtx.tenantId))
                )
            );
        }

        const activeSessions = await db.query.shiftSessions.findMany({
            where: and(...conditions),
        });

        // Filter sessions that have worked >300 minutes (5 hours) or have 0 break minutes
        const overdueSessions = activeSessions.filter(s => {
            const worked = s.totalWorkMinutes || 0;
            const breakMins = s.totalBreakMinutes || 0;
            return worked >= 240 && breakMins === 0; // >4 hours without break
        });

        if (overdueSessions.length === 0) {
            return NextResponse.json({
                success: true,
                message: 'No hay colaboradores con descanso pendiente en este momento.',
                remindedCount: 0,
            });
        }

        let sentCount = 0;
        const now = new Date();

        for (const s of overdueSessions) {
            try {
                // Get user info
                const user = await db.query.users.findFirst({
                    where: eq(users.id, s.userId),
                });

                if (user) {
                    await NotificationDispatcher.sendNotification({
                        userId: s.userId,
                        title: '⏰ Recordatorio de Descanso (NOM-035 / LFT)',
                        message: `Hola ${user.name}, llevas más de 4 horas continuas de turno. Recuerda tomar tu descanso reglamentario de 30 minutos.\n\nEnvía "pausa" por WhatsApp para registrarlo.`,
                        type: 'warning',
                        eventType: 'shift_reminder',
                        actionUrl: `/dashboard/labor/breaks`,
                        actionLabel: 'Ver Descansos',
                        metadata: {
                            hoursWorked: Math.round((s.totalWorkMinutes || 0) / 60),
                            branchId: s.branchId,
                        },
                    });

                    await db.insert(breakReminderLogs).values({
                        sessionId: s.id,
                        userId: s.userId,
                        branchId: s.branchId,
                        reminderType: 'BREAK_DUE',
                        message: `Recordatorio masivo enviado a ${user.name}`,
                        channel: 'WHATSAPP',
                        triggeredAt: now,
                        sentAt: now,
                    });

                    sentCount++;
                }
            } catch (err) {
                console.error(`Failed to send reminder for user ${s.userId}:`, err);
            }
        }

        return NextResponse.json({
            success: true,
            message: `Se enviaron ${sentCount} recordatorios por WhatsApp.`,
            remindedCount: sentCount,
        });
    } catch (error) {
        if (isApiError(error)) {
            return NextResponse.json({ error: error.message }, { status: error.statusCode });
        }
        console.error('Error sending bulk break reminders:', error);
        return NextResponse.json(
            { error: 'Error al enviar recordatorios masivos' },
            { status: 500 }
        );
    }
}
