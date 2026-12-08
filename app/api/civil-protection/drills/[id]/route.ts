import { NextRequest } from "next/server";
import { z } from "zod";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import {
    getDrillById,
    updateDrill,
    deleteDrill,
} from "@/lib/services/civil-protection-service";

const READ_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR", "READONLY"]);
const WRITE_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"]);

function assertDrillBranchAccess(user: { role: Role; branchId?: string | null }, branchId: string | null | undefined) {
    const effective = enforceBranchScope(user.role, user.branchId, branchId);
    if (effective && branchId && effective !== branchId) {
        throw ApiError.forbidden("No tienes acceso a simulacros de otra sucursal.");
    }
}

const updateDrillSchema = z.object({
    drillType: z.enum([
        "EVACUACION",
        "CONFINAMIENTO",
        "SIMULACRO_GENERAL",
        "SISMO",
        "INCENDIO",
        "OTRO",
    ]).optional(),
    result: z
        .enum(["EXITOSO", "ACEPTABLE", "REQUIERE_MEJORA", "FALLIDO"])
        .nullable()
        .optional(),
    drillDate: z.coerce.date().optional(),
    participantsCount: z.number().int().min(0).optional(),
    evacuationTimeSec: z.number().int().min(0).optional(),
    activatedAlarm: z.boolean().optional(),
    observations: z.string().optional(),
    evidenceUrls: z.array(z.string()).optional(),
    reportUrl: z.string().optional(),
    coordinatorName: z.string().optional(),
    coordinatorPhone: z.string().optional(),
    workflowInstanceId: z.string().uuid().optional(),
});

export async function GET(
    _req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { tenantId, user } = await requireTenantAuth();
        if (!READ_ROLES.has(user.role)) throw ApiError.forbidden("Sin permiso para consultar simulacros.");
        const { id } = await params;
        const drill = await getDrillById(tenantId, id);
        assertDrillBranchAccess(user, (drill as any)?.branchId);
        return ApiHandler.success(drill);
    } catch (error) {
        return ApiHandler.error(error);
    }
}

export async function PATCH(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { tenantId, user } = await requireTenantAuth();
        if (!WRITE_ROLES.has(user.role)) throw ApiError.forbidden("Sin permiso para modificar simulacros.");
        const { id } = await params;
        const existing = await getDrillById(tenantId, id);
        assertDrillBranchAccess(user, (existing as any)?.branchId);
        const body = await req.json();
        const data = updateDrillSchema.parse(body);

        if (Object.keys(data).length === 0) {
            throw ApiError.badRequest("No se enviaron campos para actualizar.");
        }

        const drill = await updateDrill(tenantId, user.id, id, data);
        return ApiHandler.success(drill);
    } catch (error) {
        return ApiHandler.error(error);
    }
}

export async function DELETE(
    _req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { tenantId, user } = await requireTenantAuth();
        if (!WRITE_ROLES.has(user.role)) throw ApiError.forbidden("Sin permiso para eliminar simulacros.");
        const { id } = await params;
        const existing = await getDrillById(tenantId, id);
        assertDrillBranchAccess(user, (existing as any)?.branchId);
        await deleteDrill(tenantId, id);
        return ApiHandler.success({ deleted: true });
    } catch (error) {
        return ApiHandler.error(error);
    }
}
