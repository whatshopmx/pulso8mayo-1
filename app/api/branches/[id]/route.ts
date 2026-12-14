import { NextRequest } from "next/server";
import { z } from "zod";
import { BranchService } from "@/lib/services/branch-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { updateBranchSchema } from "@/lib/validations/branch";
import { requireRoleAuth, requireTenantAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { hasActorPermission } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { updateAuditedBranch, deactivateAuditedBranch } from "@/lib/services/branch-audit-service";

/**
 * H4 (`tasks/plan-imss-operacion.md`): el `PATCH` sólo comprobaba pertenencia
 * (`requireTenant` + `getBranch`), así que cualquier sesión de la empresa podía
 * reescribir la sucursal —incluido su registro patronal—. La edición vive en
 * `/dashboard/company`, que es `SUPER_ADMIN`/`ADMIN`; el guard replica esa
 * decisión en el servidor.
 *
 * `DELETE` no desactiva una tabla: marca `active = false`, lo que saca a la
 * sucursal de los selectores y de las consultas de alcance. Se protege con el
 * mismo criterio porque el hueco era el mismo.
 */
const BRANCH_WRITE_ROLES = ['SUPER_ADMIN', 'OWNER', 'ADMIN'] as const;
const updateBody = updateBranchSchema.safeExtend({ reason: configChangeReasonSchema }).strict()
    .refine(value => Object.entries(value).some(([key, item]) => key !== "reason" && item !== undefined), "Incluye al menos un dato de sucursal.");

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireTenantAuth();
        assertFunctionalPermission(auth.user, "branches", "read");
        const id = z.string().uuid().parse((await params).id).toLowerCase();
        const scope = resolveBranchScope(auth.user.role, auth.branchId, null);
        if (scope.kind === "NONE" || (scope.kind === "BRANCH" && scope.branchId !== id)) throw ApiError.forbidden();
        const branch = await BranchService.getBranch(id, auth.tenantId);
        const { inviteToken, managerInviteToken, ...safe } = branch;
        const managesInvitations = BRANCH_WRITE_ROLES.some(role => role === auth.user.role) && hasActorPermission(auth.user, "branches", "update");
        return ApiHandler.success({ ...safe,
            ...(managesInvitations || (auth.user.role === "GERENTE" && auth.branchId === id) ? { inviteToken } : {}),
            ...(managesInvitations ? { managerInviteToken } : {}),
        });
    } catch (error) {
        return ApiHandler.error(error);
    }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireRoleAuth([...BRANCH_WRITE_ROLES]);
        assertFunctionalPermission(auth.user, "branches", "update");
        const id = z.string().uuid().parse((await params).id);
        const { reason, ...data } = updateBody.parse(await req.json());
        const updated = await updateAuditedBranch(auth.tenantId, id, data, { actorId: auth.user.id, reason });
        return ApiHandler.success(updated);
    } catch (error) {
        return ApiHandler.error(error);
    }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
    try {
        const auth = await requireRoleAuth([...BRANCH_WRITE_ROLES]);
        assertFunctionalPermission(auth.user, "branches", "update");
        const id = z.string().uuid().parse((await params).id);
        const { reason } = z.object({ reason: configChangeReasonSchema }).strict().parse(await req.json());
        const branch = await deactivateAuditedBranch(auth.tenantId, id, { actorId: auth.user.id, reason });
        return ApiHandler.success({ message: "Branch deleted", branch });
    } catch (error) {
        return ApiHandler.error(error);
    }
}
