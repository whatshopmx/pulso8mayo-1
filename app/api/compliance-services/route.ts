import { NextRequest } from "next/server";
import { equipmentService } from "@/lib/services/equipment-service";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { requireTenant, requireAuth } from "@/lib/tenant-context";
import { assertBranchOfCompany, enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import { z } from "zod";

const COMPLIANCE_READ_ROLES: ReadonlySet<string> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
]);

const COMPLIANCE_WRITE_ROLES: ReadonlySet<string> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
]);

const createComplianceServiceSchema = z.object({
  branchId: z.string().optional(),
  serviceType: z.string().min(1, "El tipo de servicio es requerido"),
  serviceName: z.string().min(1, "El nombre del servicio es requerido"),
  regulationReference: z.string().optional(),
  isMandatory: z.boolean().optional(),
  frequency: z.string().min(1, "La frecuencia es requerida"),
  customDays: z.number().optional(),
  providerId: z.string().optional(),
  providerName: z.string().optional(),
  providerContact: z.string().optional(),
  nextServiceDate: z.string().optional(),
  serviceAreas: z.array(z.string()).optional(),
  specialInstructions: z.string().optional(),
  workflowTemplateId: z.string().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);
    if (!tenant.id) {
      return ApiHandler.error(new Error("Unauthorized"), 401);
    }
    if (!COMPLIANCE_READ_ROLES.has(user.role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para consultar servicios de cumplimiento."));
    }

    const { searchParams } = new URL(request.url);
    const branchIdParam = searchParams.get("branchId");
    const scope = resolveBranchScope(
      user.role as Role,
      user.branchId,
      branchIdParam && branchIdParam !== "all" ? branchIdParam : null
    );
    if (scope.kind === "NONE") {
      return ApiHandler.success([]);
    }

    let targetBranchId: string | undefined;
    if (scope.kind === "BRANCH") {
      await assertBranchOfCompany(tenant.id, scope.branchId);
      targetBranchId = scope.branchId;
    }

    const services = await equipmentService.getComplianceServicesByBranch(targetBranchId, tenant.id);

    return ApiHandler.success(services);
  } catch (error) {
    return ApiHandler.error(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const [{ user }, tenant] = await Promise.all([requireAuth(), requireTenant()]);

    if (!tenant.id) {
      return ApiHandler.error(new Error("Unauthorized"), 401);
    }
    if (!COMPLIANCE_WRITE_ROLES.has(user.role)) {
      return ApiHandler.error(ApiError.forbidden("No tienes permisos para crear servicios de cumplimiento."));
    }

    const body = await request.json();
    const validatedData = createComplianceServiceSchema.parse(body);

    const requestedBranchId = validatedData.branchId || user.branchId || tenant.branchId;
    if (!requestedBranchId) {
      return ApiHandler.error(new Error("Sucursal requerida"), 400);
    }

    const effectiveBranchId = enforceBranchScope(user.role as Role, user.branchId, requestedBranchId);
    if (!effectiveBranchId || effectiveBranchId !== requestedBranchId) {
      return ApiHandler.error(ApiError.forbidden("Solo puedes registrar servicios de cumplimiento en tu sucursal."));
    }
    await assertBranchOfCompany(tenant.id, effectiveBranchId);

    const service = await equipmentService.createComplianceService({
      companyId: tenant.id,
      branchId: effectiveBranchId,
      serviceType: validatedData.serviceType,
      serviceName: validatedData.serviceName,
      regulationReference: validatedData.regulationReference,
      isMandatory: validatedData.isMandatory ?? true,
      frequency: validatedData.frequency,
      customDays: validatedData.customDays,
      providerId: validatedData.providerId || undefined,
      providerName: validatedData.providerName,
      providerContact: validatedData.providerContact,
      nextServiceDate: validatedData.nextServiceDate ? new Date(validatedData.nextServiceDate) : undefined,
      serviceAreas: validatedData.serviceAreas || [],
      specialInstructions: validatedData.specialInstructions,
      workflowTemplateId: validatedData.workflowTemplateId || undefined,
    }, user.id);

    return ApiHandler.success(service, 201);
  } catch (error) {
    return ApiHandler.error(error);
  }
}
