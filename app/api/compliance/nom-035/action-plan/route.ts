import { NextRequest } from "next/server";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireTenant, requireAuth } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { NOM035Service } from "@/lib/services/compliance/nom035-service";
import { z } from "zod";

const READ_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR", "READONLY"]);
const WRITE_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE", "SUPERVISOR"]);

const createActionPlanSchema = z.object({
  branchId: z.string().uuid().optional(),
  title: z.string().min(1, "El título es obligatorio"),
  description: z.string().optional(),
  riskCategory: z.string().default("GENERAL"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  status: z.enum(["PENDING", "IN_PROGRESS", "RESOLVED", "CANCELLED"]).default("PENDING"),
  assignedTo: z.string().optional(),
  dueDate: z.string().optional().transform(val => val ? new Date(val) : undefined),
  remediationMeasures: z.array(z.any()).default([]),
  evidenceUrl: z.string().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!tenant.id) {
      return ApiHandler.error("Tenant ID is required", 400);
    }
    if (!READ_ROLES.has(user.role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para consultar planes de acción NOM-035."));
    }

    const { searchParams } = new URL(request.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;
    const status = searchParams.get("status") || undefined;
    const priority = searchParams.get("priority") || undefined;

    const effectiveBranchId = enforceBranchScope(user.role, user.branchId, requestedBranchId) ?? undefined;
    if (effectiveBranchId) {
      await assertBranchOfCompany(tenant.id, effectiveBranchId);
    }

    const plans = await NOM035Service.getActionPlans(tenant.id, {
      branchId: effectiveBranchId,
      status,
      priority,
    });

    return ApiHandler.success(plans);
  } catch (error: any) {
    console.error("[NOM-035 Action Plan API] Error in GET:", error);
    return ApiHandler.error(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!tenant.id) {
      return ApiHandler.error("Tenant ID is required", 400);
    }
    if (!WRITE_ROLES.has(user.role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para crear planes de acción NOM-035."));
    }

    const body = await request.json();
    const result = createActionPlanSchema.safeParse(body);

    if (!result.success) {
      return ApiHandler.error(result.error.issues[0]?.message || "Invalid payload", 400);
    }

    const requestedBranchId = result.data.branchId || tenant.branchId || undefined;
    const effectiveBranchId = enforceBranchScope(user.role, user.branchId, requestedBranchId) ?? undefined;
    if (result.data.branchId && effectiveBranchId && result.data.branchId !== effectiveBranchId) {
      return ApiHandler.error(ApiError.forbidden("No puedes crear planes de acción en otra sucursal."));
    }
    if (effectiveBranchId) {
      await assertBranchOfCompany(tenant.id, effectiveBranchId);
    }

    const newPlan = await NOM035Service.createActionPlan({
      ...result.data,
      companyId: tenant.id,
      branchId: effectiveBranchId,
    });

    return ApiHandler.success(newPlan, 201);
  } catch (error: any) {
    console.error("[NOM-035 Action Plan API] Error in POST:", error);
    return ApiHandler.error(error);
  }
}
