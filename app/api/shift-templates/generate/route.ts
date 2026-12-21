import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { db } from "@/lib/db";
import { shiftTemplates, plannedShifts, users } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { parseISO, format, eachDayOfInterval } from "date-fns";

const SHIFT_GENERATE_ROLES: ReadonlySet<Role> = new Set([
    "SUPER_ADMIN",
    "OWNER",
    "ADMIN",
    "GERENTE",
    "SUPERVISOR",
]);

// Schema para generar turnos desde plantilla
const generateFromTemplateSchema = z.object({
    templateId: z.string().uuid(),
    userIds: z.array(z.string()),
    validFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * POST /api/shift-templates/generate
 * Genera turnos concretos desde una plantilla para un rango de fechas
 */
export async function POST(req: NextRequest) {
    try {
        const tenant = await requireTenant();
        const { user } = await requireAuth();
        if (!tenant.id) {
            return ApiHandler.error(new Error("No company assigned"), { status: 403 });
        }

        const role = user.role as Role;
        if (!SHIFT_GENERATE_ROLES.has(role)) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permisos para generar turnos desde plantillas.")
            );
        }

        const body = await req.json();
        const data = generateFromTemplateSchema.parse(body);

        // Obtener la plantilla acotada estrictamente al tenant
        const template = await db.query.shiftTemplates.findFirst({
            where: and(
                eq(shiftTemplates.id, data.templateId),
                eq(shiftTemplates.companyId, tenant.id)
            ),
        });

        if (!template) {
            return ApiHandler.error(ApiError.notFound("Plantilla no encontrada"));
        }

        const scope = resolveBranchScope(role, user.branchId ?? tenant.branchId ?? null, template.branchId ?? null);
        if (
            scope.kind === "NONE" ||
            (scope.kind === "BRANCH" && template.branchId && template.branchId !== scope.branchId)
        ) {
            return ApiHandler.error(
                ApiError.forbidden("No tienes permisos para generar turnos en otra sucursal.")
            );
        }

        // Verificar que todos los userIds pertenezcan a la empresa
        const uniqueUserIds = Array.from(new Set(data.userIds));
        if (uniqueUserIds.length > 0) {
            const validUsers = await db
                .select({ id: users.id })
                .from(users)
                .where(and(eq(users.companyId, tenant.id), inArray(users.id, uniqueUserIds)));
            if (validUsers.length !== uniqueUserIds.length) {
                return ApiHandler.error(
                    ApiError.forbidden("Uno o más usuarios no pertenecen a tu empresa.")
                );
            }
        }

        // Generar todas las fechas en el rango
        const allDates = eachDayOfInterval({
            start: parseISO(data.validFrom),
            end: parseISO(data.validUntil),
        });

        // Filtrar fechas que coinciden con los días de la semana de la plantilla
        const validDates = allDates.filter(date => {
            const dayOfWeek = date.getDay(); // 0=domingo, 1=lunes, ..., 6=sábado
            return template.daysOfWeek?.includes(dayOfWeek);
        });

        // Crear turnos para cada usuario y fecha válida
        const shiftsToCreate = [];

        for (const userId of uniqueUserIds) {
            for (const date of validDates) {
                const dateStr = format(date, "yyyy-MM-dd");

                shiftsToCreate.push({
                    companyId: tenant.id,
                    userId,
                    branchId: template.branchId || tenant.id!, // Fallback a company si no hay branch
                    shiftDate: dateStr,
                    startTime: template.startTime,
                    endTime: template.endTime,
                    role: template.role,
                    templateId: template.id,
                    status: "DRAFT" as const,
                    createdBy: user.id ?? tenant.userId,
                });
            }
        }

        // Insertar en lotes de 100 para evitar timeouts
        const createdShifts = [];
        for (let i = 0; i < shiftsToCreate.length; i += 100) {
            const batch = shiftsToCreate.slice(i, i + 100);
            const result = await db.insert(plannedShifts).values(batch).returning();
            createdShifts.push(...result);
        }

        return ApiHandler.success({
            shifts: createdShifts,
            count: createdShifts.length,
            datesGenerated: validDates.length,
            usersCount: uniqueUserIds.length,
        });
    } catch (error) {
        console.error("Error generating shifts from template:", error);
        if (error instanceof z.ZodError) {
            return ApiHandler.error(new Error(`Validación: ${error.issues.map(e => e.message).join(", ")}`), { status: 400 });
        }
        return ApiHandler.error(error);
    }
}
