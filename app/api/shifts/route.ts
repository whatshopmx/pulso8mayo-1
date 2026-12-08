import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireTenant, requireAuth } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import { db } from "@/lib/db";
import { plannedShifts, users, branches } from "@/lib/db/schema";
import { eq, and, gte, lte, inArray } from "drizzle-orm";
import { z } from "zod";
import { addDays, parseISO, format, isWithinInterval, startOfWeek } from "date-fns";
import { NotificationDispatcher } from "@/lib/services/notification-dispatcher";
import { evaluarTurno, evaluarTurnos, mensajesConRegla, type TurnoAValidar } from "@/lib/labor/shift-rules";
import { veredictoDeTurno } from "@/lib/labor/shift-overrides";

// Schema para crear un turno individual
const createShiftSchema = z.object({
    userId: z.string(),
    branchId: z.string().uuid(),
    shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), // "YYYY-MM-DD"
    startTime: z.string().regex(/^\d{2}:\d{2}$/),       // "HH:MM"
    endTime: z.string().regex(/^\d{2}:\d{2}$/),         // "HH:MM"
    role: z.string(),
    notes: z.string().optional(),
    templateId: z.string().uuid().optional(),
});

// Schema para creación bulk de turnos
const bulkCreateShiftsSchema = z.array(z.object({
    userId: z.string(),
    branchId: z.string().uuid(),
    shiftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().regex(/^\d{2}:\d{2}$/),
    endTime: z.string().regex(/^\d{2}:\d{2}$/),
    role: z.string(),
    notes: z.string().optional(),
}));

/**
 * Turnos existentes que la política necesita para juzgar a uno nuevo.
 *
 * Es la ventana que mira cada regla: el día del turno (solapamiento), la semana
 * (máximo semanal) y el día anterior (descanso). Se acota por **empresa** y no
 * sólo por empleado: los turnos de otro tenant no son un límite de esta agenda
 * y leerlos para descartarlos sería una fuga por el lado contrario.
 *
 * `shift_date` es texto `YYYY-MM-DD`, así que el rango se compara como fecha de
 * negocio: los timestamps de zona horaria no aplican aquí.
 */
async function turnosParaValidar(
    companyId: string,
    referencia: { userId: string; shiftDate: string }
): Promise<TurnoAValidar[]> {
    const semana = startOfWeek(parseISO(referencia.shiftDate), { weekStartsOn: 1 });
    const desde = format(addDays(semana, -1), "yyyy-MM-dd");
    const hasta = format(addDays(semana, 7), "yyyy-MM-dd");

    const filas = await db
        .select({
            id: plannedShifts.id,
            userId: plannedShifts.userId,
            shiftDate: plannedShifts.shiftDate,
            startTime: plannedShifts.startTime,
            endTime: plannedShifts.endTime,
            status: plannedShifts.status,
        })
        .from(plannedShifts)
        .where(and(
            eq(plannedShifts.companyId, companyId),
            eq(plannedShifts.userId, referencia.userId),
            gte(plannedShifts.shiftDate, desde),
            lte(plannedShifts.shiftDate, hasta)
        ));

    return filas;
}

/**
 * GET /api/shifts
 * Obtiene turnos planificados para un rango de fechas y sucursal
 * Query params: branchId, start, end, userId (opcional)
 */
export async function GET(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        
        // If user doesn't have a company assigned, return empty list
        if (!tenant.id) {
            return ApiHandler.success([]);
        }
        
        const searchParams = req.nextUrl.searchParams;
        const branchId = searchParams.get("branchId");
        const start = searchParams.get("start");
        const end = searchParams.get("end");
        const userId = searchParams.get("userId");

        if (!branchId) {
            return ApiHandler.error(ApiError.badRequest("Branch ID is required"));
        }

        const { user: authUser } = await requireAuth();
        await assertBranchOfCompany(tenant.id, branchId);
        const effectiveBranchId = enforceBranchScope(authUser.role, authUser.branchId, branchId);
        if (!effectiveBranchId || effectiveBranchId !== branchId) {
            return ApiHandler.error(ApiError.forbidden("No tienes acceso a esta sucursal"));
        }

        // Construir where clause acotado estrictamente al tenant
        const conditions = [
            eq(plannedShifts.companyId, tenant.id),
            eq(plannedShifts.branchId, effectiveBranchId),
        ];
        
        if (start) {
            conditions.push(gte(plannedShifts.shiftDate, start));
        }
        
        if (end) {
            conditions.push(lte(plannedShifts.shiftDate, end));
        }
        
        if (userId) {
            conditions.push(eq(plannedShifts.userId, userId));
        }

        const rawShifts = await db.query.plannedShifts.findMany({
            where: and(...conditions),
            orderBy: (shifts, { asc }) => [asc(shifts.shiftDate), asc(shifts.startTime)],
        });

        // Transform to include user and branch data, and combine date/time
        const shiftsWithDetails = await Promise.all(
            rawShifts.map(async (shift) => {
                const user = await db.query.users.findFirst({
                    where: eq(users.id, shift.userId),
                    columns: { name: true, image: true }
                });

                const branch = await db.query.branches.findFirst({
                    where: eq(branches.id, shift.branchId),
                    columns: { name: true }
                });

                // Combine shiftDate and startTime/endTime into ISO datetime strings
                const startDateTime = new Date(`${shift.shiftDate}T${shift.startTime}`);
                const endDateTime = new Date(`${shift.shiftDate}T${shift.endTime}`);

                return {
                    id: shift.id,
                    companyId: shift.companyId,
                    userId: shift.userId,
                    userName: user?.name || 'Unknown User',
                    branchId: shift.branchId,
                    branchName: branch?.name || 'Unknown Branch',
                    role: shift.role,
                    startTime: startDateTime.toISOString(),
                    endTime: endDateTime.toISOString(),
                    date: shift.shiftDate,
                    status: shift.status as "DRAFT" | "PUBLISHED",
                    notes: shift.notes,
                    templateId: shift.templateId,
                };
            })
        );

        return ApiHandler.success(shiftsWithDetails);
    } catch (error) {
        console.error("Error fetching shifts:", error);
        return ApiHandler.error(error);
    }
}

/**
 * POST /api/shifts
 * Crea uno o múltiples turnos planificados
 * Body: Shift | Shift[]
 */
export async function POST(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        
        // If user doesn't have a company assigned, reject the request
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Company not assigned to user"));
        }
        
        const body = await req.json();
        
        // Determinar si es bulk o individual
        const isArray = Array.isArray(body);
        const data = isArray
            ? bulkCreateShiftsSchema.parse(body)
            : [createShiftSchema.parse(body)];

        const { user: authUser } = await requireAuth();

        // Validaciones por cada turno
        const validatedShifts = [];
        for (const shiftData of data) {
            // 1. Verificar que el usuario existe y pertenece a la misma empresa
            const user = await db.query.users.findFirst({
                where: and(
                    eq(users.id, shiftData.userId),
                    eq(users.companyId, tenant.id!)
                ),
            });

            if (!user) {
                return ApiHandler.error(ApiError.notFound(`Usuario no encontrado: ${shiftData.userId}`));
            }

            // 2. Verificar que la sucursal existe, pertenece a la compañía y al alcance del usuario
            const effectiveBranchId = enforceBranchScope(authUser.role, authUser.branchId, shiftData.branchId);
            if (!effectiveBranchId || effectiveBranchId !== shiftData.branchId) {
                return ApiHandler.error(ApiError.forbidden("No tienes permiso sobre la sucursal solicitada"));
            }

            const branch = await db.query.branches.findFirst({
                where: and(
                    eq(branches.id, shiftData.branchId),
                    eq(branches.companyId, tenant.id!)
                ),
            });

            if (!branch) {
                return ApiHandler.error(ApiError.forbidden("Sucursal no encontrada o no pertenece a tu compañía"));
            }

            // 3-5. Reglas de negocio: una sola política (C09).
            //
            // Antes esta ruta tenía su propio juego —fin posterior al inicio con
            // excepción nocturna, 12 horas máximas y solapamiento— mientras la
            // pantalla usaba otro (8/48/8 horas) y el servicio de escritura un
            // tercero. Ahora las tres preguntan a `lib/labor/shift-rules.ts` y
            // contestan lo mismo.
            const turnosDelEmpleado = await turnosParaValidar(tenant.id!, shiftData);
            const veredicto = evaluarTurno(
                {
                    id: `nuevo:${shiftData.userId}:${shiftData.shiftDate}`,
                    userId: shiftData.userId,
                    shiftDate: shiftData.shiftDate,
                    startTime: shiftData.startTime,
                    endTime: shiftData.endTime,
                    status: "DRAFT",
                },
                turnosDelEmpleado
            );

            // La jornada de 8 h bloquea; la excepción auditada es la salida.
            const veredictoFinal = await veredictoDeTurno(
                tenant.id!,
                veredicto,
                shiftData.userId,
                shiftData.shiftDate
            );

            if (!veredictoFinal.valido) {
                return ApiHandler.error(ApiError.badRequest(mensajesConRegla(veredictoFinal.errores)));
            }

            validatedShifts.push({
                ...shiftData,
                companyId: tenant.id!,
                status: "DRAFT" as const,
                createdBy: tenant.userId,
            });
        }

        // Insertar turnos validados
        const newShifts = await db.insert(plannedShifts).values(validatedShifts).returning();

        return ApiHandler.success({
            shifts: newShifts,
            count: newShifts.length,
        });
    } catch (error) {
        console.error("Error creating shifts:", error);
        if (error instanceof z.ZodError) {
            return ApiHandler.error(ApiError.badRequest(`Validación fallida: ${error.issues.map(issue => issue.message).join(", ")}`));
        }
        return ApiHandler.error(error as Error);
    }
}

/**
 * PUT /api/shifts
 * Actualiza uno o múltiples turnos planificados
 * Body: { shifts: ShiftUpdate[] } o ShiftUpdate para individual
 */
export async function PUT(req: NextRequest) {
    try {
        const tenant = await requireTenant();

        // If user doesn't have a company assigned, reject the request
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Company not assigned to user"));
        }

        const body = await req.json();

        // Determinar si es bulk o individual
        const isArray = Array.isArray(body.shifts || body);
        const data = isArray ? body.shifts : [body];

        const updateSchema = z.object({
            id: z.string().uuid(),
            status: z.enum(["DRAFT", "PUBLISHED", "CANCELLED"]).optional(),
            notes: z.string().optional(),
            role: z.string().optional(),
            startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
            endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        });

        const validatedUpdates = updateSchema.array().parse(data);

        // Validar permisos y existencia
        const updatedShifts = [];
        for (const update of validatedUpdates) {
            const existing = await db.query.plannedShifts.findFirst({
                where: eq(plannedShifts.id, update.id),
            });

            if (!existing) {
                return ApiHandler.error(ApiError.notFound(`Turno no encontrado: ${update.id}`));
            }

            // Verificar que pertenece a la compañía
            const branch = await db.query.branches.findFirst({
                where: and(
                    eq(branches.id, existing.branchId),
                    eq(branches.companyId, tenant.id!)
                ),
            });

            if (!branch) {
                return ApiHandler.error(ApiError.forbidden("No tienes permiso para modificar este turno"));
            }

            // Si cambian las horas, la misma política que decide la creación.
            // Antes el `PUT` repetía el parche de 12 horas con su propio
            // `parseInt("07:00")` → 7, y no miraba solapamiento ni semana.
            if (update.startTime || update.endTime) {
                const startTime = update.startTime || existing.startTime;
                const endTime = update.endTime || existing.endTime;
                const candidatos = [
                    ...(await turnosParaValidar(tenant.id!, {
                        userId: existing.userId,
                        shiftDate: existing.shiftDate,
                    })),
                    {
                        id: existing.id,
                        userId: existing.userId,
                        shiftDate: existing.shiftDate,
                        startTime,
                        endTime,
                        status: existing.status,
                    },
                ];

                const veredicto = await veredictoDeTurno(
                    tenant.id!,
                    evaluarTurnos(candidatos),
                    existing.userId,
                    existing.shiftDate
                );

                if (!veredicto.valido) {
                    return ApiHandler.error(
                        ApiError.badRequest(
                            mensajesConRegla(
                            veredicto.errores.filter((e) => e.regla !== "MAX_CONSECUTIVE_DAYS")
                        ) || "El cambio de horario no cumple la política de turnos."
                        )
                    );
                }
            }

            // Actualizar
            const [updated] = await db.update(plannedShifts)
                .set({
                    ...update,
                    updatedAt: new Date()
                })
                .where(eq(plannedShifts.id, update.id))
                .returning();

            updatedShifts.push(updated);
        }

        // Send notifications for newly published shifts
        const newlyPublished = updatedShifts.filter(s => s.status === "PUBLISHED");
        if (newlyPublished.length > 0) {
            await notifyEmployeesOfPublishedShifts(newlyPublished);
        }

        return ApiHandler.success({
            shifts: updatedShifts,
            count: updatedShifts.length,
        });
    } catch (error) {
        console.error("Error updating shifts:", error);
        if (error instanceof z.ZodError) {
            return ApiHandler.error(ApiError.badRequest(`Validación fallida: ${error.issues.map(issue => issue.message).join(", ")}`));
        }
        return ApiHandler.error(error as Error);
    }
}

/**
 * DELETE /api/shifts
 * Elimina un turno planificado por ID
 * Query params: id
 */
export async function DELETE(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        
        // If user doesn't have a company assigned, reject the request
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Company not assigned to user"));
        }
        
        const searchParams = req.nextUrl.searchParams;
        const id = searchParams.get("id");

        if (!id) {
            return ApiHandler.error(ApiError.badRequest("Shift ID is required"));
        }

        const { user: authUser } = await requireAuth();

        // Verificar que el turno existe y pertenece a la empresa del tenant
        const shift = await db.query.plannedShifts.findFirst({
            where: and(
                eq(plannedShifts.id, id),
                eq(plannedShifts.companyId, tenant.id)
            ),
        });

        if (!shift) {
            return ApiHandler.error(ApiError.notFound("Turno no encontrado"));
        }

        const effectiveBranchId = enforceBranchScope(authUser.role, authUser.branchId, shift.branchId);
        if (!effectiveBranchId || effectiveBranchId !== shift.branchId) {
            return ApiHandler.error(ApiError.forbidden("No tienes permiso para cancelar turnos de otra sucursal"));
        }

        // En lugar de eliminar, marcamos como CANCELLED
        const [updatedShift] = await db.update(plannedShifts)
            .set({ status: "CANCELLED", updatedAt: new Date() })
            .where(and(eq(plannedShifts.id, id), eq(plannedShifts.companyId, tenant.id)))
            .returning();

        return ApiHandler.success(updatedShift);
    } catch (error) {
        console.error("Error deleting shift:", error);
        return ApiHandler.error(error);
    }
}

/**
 * Send notifications to employees when their shifts are published
 */
async function notifyEmployeesOfPublishedShifts(shifts: any[]) {
    const payloads = await Promise.all(
        shifts.map(async (shift) => {
            const user = await db.query.users.findFirst({
                where: eq(users.id, shift.userId),
            });
            const branch = await db.query.branches.findFirst({
                where: eq(branches.id, shift.branchId),
            });

            return {
                userId: shift.userId,
                title: 'Nuevo Turno Asignado',
                message: `Se te ha asignado un turno: ${shift.role} el ${shift.shiftDate} de ${shift.startTime} a ${shift.endTime}`,
                type: 'info' as const,
                eventType: 'schedule_change' as const,
                actionUrl: `/dashboard/labor/shifts`,
                actionLabel: 'Ver turnos',
                metadata: {
                    changeDescription: `Nuevo turno asignado: ${shift.role} el ${shift.shiftDate} de ${shift.startTime} a ${shift.endTime} en ${branch?.name || 'Sucursal'}`,
                },
            };
        })
    );

    await NotificationDispatcher.sendBatchNotifications(payloads);
}
