import { z } from "zod";
import { requireRoleAuth, assertFunctionalPermission } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { CompanyService } from "@/lib/services/company-service";
import { updateCompanySchema } from "@/lib/validations/company";
import { hasActorPermission } from "@/lib/permissions";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";

const roles = ["SUPER_ADMIN", "OWNER", "ADMIN"] as const;
const schema = updateCompanySchema.pick({ name: true, taxId: true }).extend({
  name: z.string().trim().min(2, "Escribe el nombre de la empresa.").optional(),
  taxId: z.string().trim().optional(),
  reason: configChangeReasonSchema,
}).strict().refine(value => value.name !== undefined || value.taxId !== undefined, "Incluye nombre o RFC.");
const publicCompany = (company: Awaited<ReturnType<typeof CompanyService.getCompany>>) => ({
  id: company.id, name: company.name, taxId: company.taxId,
});

export async function GET() {
  try {
    const auth = await requireRoleAuth([...roles]);
    assertFunctionalPermission(auth.user, "companies", "read");
    return ApiHandler.success({ ...publicCompany(await CompanyService.getCompany(auth.tenantId)),
      canEdit: hasActorPermission(auth.user, "companies", "update") });
  } catch (error) { return ApiHandler.error(error); }
}

export async function PUT(request: Request) {
  try {
    const auth = await requireRoleAuth([...roles]);
    assertFunctionalPermission(auth.user, "companies", "update");
    const { reason, ...data } = schema.parse(await request.json());
    const company = await CompanyService.updateProfileWithAudit(auth.tenantId, data, { actorId: auth.user.id, reason });
    return ApiHandler.success({ ...publicCompany(company), canEdit: true });
  } catch (error) { return ApiHandler.error(error); }
}
