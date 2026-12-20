import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { NOM035Service } from "@/lib/services/compliance/nom035-service";
import { z } from "zod";

const READ_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);
const WRITE_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
]);
const DELETE_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
]);

function assertPlanBranchInScope(
  role: Role,
  userBranchId: string | null | undefined,
  planBranchId: string | null | undefined,
): void {
  const scope = resolveBranchScope(role, userBranchId, null);
  if (scope.kind === "NONE") {
    throw ApiError.forbidden("Tu usuario no tiene sucursal asignada para operar planes de acción.");
  }
  if (scope.kind === "BRANCH" && (!planBranchId || planBranchId !== scope.branchId)) {
    throw ApiError.forbidden("No tienes acceso a planes de acción de otra sucursal.");
  }
}

const updateActionPlanSchema = z.object({
  branchId: z.string().uuid().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  riskCategory: z.string().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  status: z.enum(["PENDING", "IN_PROGRESS", "RESOLVED", "CANCELLED"]).optional(),
  assignedTo: z.string().optional(),
  dueDate: z.string().optional().transform(val => val ? new Date(val) : undefined),
  remediationMeasures: z.array(z.any()).optional(),
  evidenceUrl: z.string().optional(),
});

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!READ_ROLES.has(user.role as Role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para consultar planes de acción NOM-035."));
    }

    const { id } = await params;
    const plan = await NOM035Service.getActionPlanById(id);

    if (!plan) {
      return ApiHandler.error("Action plan not found", 404);
    }

    if (plan.companyId !== tenant.id) {
      return ApiHandler.error("Forbidden", 403);
    }

    assertPlanBranchInScope(user.role as Role, user.branchId, plan.branchId);

    return ApiHandler.success(plan);
  } catch (error: unknown) {
    console.error("[NOM-035 Action Plan ID API] Error in GET:", error);
    return ApiHandler.error(error);
  }
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!WRITE_ROLES.has(user.role as Role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para editar planes de acción NOM-035."));
    }

    const { id } = await params;
    const plan = await NOM035Service.getActionPlanById(id);

    if (!plan) {
      return ApiHandler.error("Action plan not found", 404);
    }

    if (plan.companyId !== tenant.id) {
      return ApiHandler.error("Forbidden", 403);
    }

    assertPlanBranchInScope(user.role as Role, user.branchId, plan.branchId);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return ApiHandler.error("Invalid JSON body", 400);
    }

    const result = updateActionPlanSchema.safeParse(body);

    if (!result.success) {
      return ApiHandler.error(result.error.issues[0]?.message || "Invalid payload", 400);
    }

    if (result.data.branchId) {
      assertPlanBranchInScope(user.role as Role, user.branchId, result.data.branchId);
      await assertBranchOfCompany(tenant.id, result.data.branchId);
    }

    const updatedPlan = await NOM035Service.updateActionPlan(id, result.data);
    return ApiHandler.success(updatedPlan);
  } catch (error: unknown) {
    console.error("[NOM-035 Action Plan ID API] Error in PUT:", error);
    return ApiHandler.error(error);
  }
}

export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!DELETE_ROLES.has(user.role as Role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para eliminar planes de acción NOM-035."));
    }

    const { id } = await params;
    const plan = await NOM035Service.getActionPlanById(id);

    if (!plan) {
      return ApiHandler.error("Action plan not found", 404);
    }

    if (plan.companyId !== tenant.id) {
      return ApiHandler.error("Forbidden", 403);
    }

    assertPlanBranchInScope(user.role as Role, user.branchId, plan.branchId);

    await NOM035Service.deleteActionPlan(id);
    return ApiHandler.success({ deleted: true });
  } catch (error: unknown) {
    console.error("[NOM-035 Action Plan ID API] Error in DELETE:", error);
    return ApiHandler.error(error);
  }
}
