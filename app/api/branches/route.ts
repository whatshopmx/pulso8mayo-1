import { NextRequest } from "next/server";
import { z } from "zod";
import { BranchService } from "@/lib/services/branch-service";
import { ApiHandler } from "@/lib/api/response";
import { createBranchSchema } from "@/lib/validations/branch";
import { requireTenantAuth, requireRoleAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { createAuditedBranch } from "@/lib/services/branch-audit-service";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
import { hasActorPermission } from "@/lib/permissions";
import type { Role } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";

/**
 * H4 (`tasks/plan-imss-operacion.md`): crear o editar una sucursal exige rol
 * administrativo. En `GET`, cada rol recibe únicamente las sucursales dentro
 * de su alcance y nunca se exponen `inviteToken` / `managerInviteToken` a
 * roles sin permiso de invitación.
 */
const BRANCH_WRITE_ROLES = ['SUPER_ADMIN', 'OWNER', 'ADMIN'] as const;
const createBody = createBranchSchema.safeExtend({ companyId: z.never().optional(), reason: configChangeReasonSchema, requestId: z.string().uuid() }).strict();
const COMPANY_ADMIN_ROLES: ReadonlySet<Role> = new Set(['SUPER_ADMIN', 'OWNER', 'ADMIN']);

export async function GET(_req: NextRequest) {
    try {
        const auth = await requireTenantAuth();
        const role = auth.user.role as Role;

        const scope = resolveBranchScope(role, auth.branchId, null);
        if (scope.kind === 'NONE') {
            return ApiHandler.success([]);
        }
        assertFunctionalPermission(auth.user, "branches", "read");

        const branches = await BranchService.listBranches(auth.tenantId);
        const visibleBranches =
            scope.kind === 'BRANCH'
                ? branches.filter((b) => b.id === scope.branchId)
                : branches;

        const isCompanyAdmin = COMPANY_ADMIN_ROLES.has(role) && hasActorPermission(auth.user, "branches", "update");
        const sanitized = visibleBranches.map((branch) => {
            const { inviteToken, managerInviteToken, ...safeBranch } = branch as Record<string, unknown>;
            const canSeeManagerToken = isCompanyAdmin;
            const canSeeInviteToken =
                isCompanyAdmin || (role === 'GERENTE' && branch.id === auth.branchId);
            return {
                ...safeBranch,
                ...(canSeeInviteToken ? { inviteToken } : {}),
                ...(canSeeManagerToken ? { managerInviteToken } : {}),
            };
        });

        return ApiHandler.success(sanitized);
    } catch (error) {
        return ApiHandler.error(error);
    }
}

export async function POST(req: NextRequest) {
    try {
        const auth = await requireRoleAuth([...BRANCH_WRITE_ROLES]);
        assertFunctionalPermission(auth.user, "branches", "update");
        const { reason, requestId, ...data } = createBody.parse(await req.json());
        const branch = await createAuditedBranch(auth.tenantId, data, { actorId: auth.user.id, reason }, requestId);
        return ApiHandler.success(branch, branch.replayed ? 200 : 201);
    } catch (error) {
        return ApiHandler.error(error);
    }
}
