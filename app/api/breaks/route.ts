import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireTenant, requireAuth } from "@/lib/tenant-context";
import { enforceBranchScope } from "@/lib/branch-scope";
import { db } from "@/lib/db";
import { branches, breakLogs, shiftSessions } from "@/lib/db/schema";
import { eq, and, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { differenceInMinutes } from "date-fns";

const createBreakLogSchema = z.object({
    sessionId: z.string().uuid(),
    type: z.enum(["STANDARD", "MEAL", "REST", "EMERGENCY"]).default("STANDARD"),
});

const updateBreakLogSchema = z.object({
    id: z.string().uuid(),
    endTime: z.string().datetime(),
});

export async function GET(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        
        if (!tenant.id) {
            return ApiHandler.success([]);
        }
        
        const searchParams = req.nextUrl.searchParams;
        const sessionId = searchParams.get("sessionId");

        if (!sessionId) {
            return ApiHandler.error(ApiError.badRequest("Session ID es requerido"));
        }

        const { user: authUser } = await requireAuth();
        const shiftSession = await db.query.shiftSessions.findFirst({
            columns: { id: true, userId: true, branchId: true, status: true },
            where: and(
                eq(shiftSessions.id, sessionId),
                inArray(shiftSessions.branchId, db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, tenant.id)))
            ),
        });

        if (!shiftSession) {
            return ApiHandler.error(ApiError.notFound("Sesión no encontrada"));
        }

        if (authUser.role === "EMPLEADO" && shiftSession.userId !== authUser.id) {
            return ApiHandler.error(ApiError.forbidden("No puedes consultar descansos de otro empleado"));
        }
        const effectiveBranchId = enforceBranchScope(authUser.role, authUser.branchId, shiftSession.branchId);
        if (shiftSession.branchId && (!effectiveBranchId || effectiveBranchId !== shiftSession.branchId)) {
            return ApiHandler.error(ApiError.forbidden("No tienes acceso a esta sucursal"));
        }

        const breaks = await db.query.breakLogs.findMany({
            where: eq(breakLogs.sessionId, sessionId),
            orderBy: (breaks, { asc }) => asc(breaks.startTime),
        });

        return ApiHandler.success(breaks);
    } catch (error) {
        console.error("Error fetching break logs:", error);
        return ApiHandler.error(error);
    }
}

export async function POST(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Company not assigned to user"));
        }

        const { user: authUser } = await requireAuth();
        if (authUser.role === "READONLY") {
            return ApiHandler.error(ApiError.forbidden("Los usuarios de solo lectura no pueden registrar descansos"));
        }
        const body = await req.json();
        const data = createBreakLogSchema.parse(body);

        const session = await db.query.shiftSessions.findFirst({
            columns: { id: true, userId: true, branchId: true, status: true },
            where: and(
                eq(shiftSessions.id, data.sessionId),
                inArray(shiftSessions.branchId, db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, tenant.id)))
            ),
        });

        if (!session) {
            return ApiHandler.error(ApiError.notFound("Sesión no encontrada"));
        }

        if (authUser.role === "EMPLEADO" && session.userId !== authUser.id) {
            return ApiHandler.error(ApiError.forbidden("No puedes registrar descansos en la sesión de otro empleado"));
        }
        const effectiveBranchId = enforceBranchScope(authUser.role, authUser.branchId, session.branchId);
        if (session.branchId && (!effectiveBranchId || effectiveBranchId !== session.branchId)) {
            return ApiHandler.error(ApiError.forbidden("No tienes acceso a esta sucursal"));
        }

        if (session.status !== "ACTIVE") {
            return ApiHandler.error(ApiError.badRequest("La sesión debe estar activa para tomar un descanso"));
        }

        const newBreak = await db.insert(breakLogs).values({
            sessionId: data.sessionId,
            type: data.type,
            startTime: new Date(),
        }).returning();

        return ApiHandler.success(newBreak[0]);
    } catch (error) {
        console.error("Error creating break log:", error);
        if (error instanceof z.ZodError) {
            return ApiHandler.error(ApiError.badRequest(`Validación fallida: ${error.issues.map(i => i.message).join(", ")}`));
        }
        return ApiHandler.error(error as Error);
    }
}

export async function PUT(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        
        if (!tenant.id) {
            return ApiHandler.error(ApiError.forbidden("Company not assigned to user"));
        }

        const { user: authUser } = await requireAuth();
        if (authUser.role === "READONLY") {
            return ApiHandler.error(ApiError.forbidden("Los usuarios de solo lectura no pueden finalizar descansos"));
        }
        const body = await req.json();
        const data = updateBreakLogSchema.parse(body);

        const existing = await db.query.breakLogs.findFirst({
            where: eq(breakLogs.id, data.id),
        });

        if (!existing) {
            return ApiHandler.error(ApiError.notFound("Break no encontrado"));
        }

        const parentSession = await db.query.shiftSessions.findFirst({
            columns: { id: true, userId: true, branchId: true, status: true },
            where: and(
                eq(shiftSessions.id, existing.sessionId),
                inArray(shiftSessions.branchId, db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, tenant.id)))
            ),
        });

        if (!parentSession) {
            return ApiHandler.error(ApiError.notFound("Break no encontrado"));
        }

        if (authUser.role === "EMPLEADO" && parentSession.userId !== authUser.id) {
            return ApiHandler.error(ApiError.forbidden("No puedes finalizar el descanso de otro empleado"));
        }
        const effectiveBranchId = enforceBranchScope(authUser.role, authUser.branchId, parentSession.branchId);
        if (parentSession.branchId && (!effectiveBranchId || effectiveBranchId !== parentSession.branchId)) {
            return ApiHandler.error(ApiError.forbidden("No tienes acceso a esta sucursal"));
        }

        if (existing.endTime) {
            return ApiHandler.error(ApiError.badRequest("Este break ya fue finalizado"));
        }

        const endTime = new Date(data.endTime);
        const durationMinutes = differenceInMinutes(endTime, existing.startTime);

        const minDurationMap: Record<string, number> = {
            MEAL: 30,
            REST: 15,
            STANDARD: 15,
            EMERGENCY: 0,
        };
        
        const isCompliant = durationMinutes >= (minDurationMap[existing.type] || 15);

        const updated = await db.transaction(async (tx) => {
            const [row] = await tx.update(breakLogs)
                .set({
                    endTime,
                    durationMinutes,
                    isCompliant,
                    complianceNotes: isCompliant ? null : `Duración mínima requerida: ${minDurationMap[existing.type]} min`,
                })
                .where(eq(breakLogs.id, data.id))
                .returning();

            // Synchronize totalBreakMinutes on parent shiftSessions atomically
            const [agg] = await tx
                .select({
                    totalMinutes: sql<number>`coalesce(sum(${breakLogs.durationMinutes}), 0)`,
                })
                .from(breakLogs)
                .where(eq(breakLogs.sessionId, existing.sessionId));

            await tx.update(shiftSessions)
                .set({
                    totalBreakMinutes: Number(agg?.totalMinutes || 0),
                })
                .where(
                    and(
                        eq(shiftSessions.id, existing.sessionId),
                        inArray(shiftSessions.branchId, tx.select({ id: branches.id }).from(branches).where(eq(branches.companyId, tenant.id)))
                    )
                );

            return row;
        });

        return ApiHandler.success(updated);
    } catch (error) {
        console.error("Error updating break log:", error);
        if (error instanceof z.ZodError) {
            return ApiHandler.error(ApiError.badRequest(`Validación fallida: ${error.issues.map(i => i.message).join(", ")}`));
        }
        return ApiHandler.error(error as Error);
    }
}
