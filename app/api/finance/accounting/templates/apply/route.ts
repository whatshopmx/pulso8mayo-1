import type { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";
import { hasPermission } from "@/lib/permissions";
import { getRoleScope } from "@/lib/rbac/resource-scope";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";
import { applyAccountingTemplate, applyTemplateSchema } from "@/lib/services/accounting/template-service";

export async function POST(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "update");
    if (!hasPermission(ctx.role, "settings", "update") || getRoleScope(ctx.role) !== "COMPANY") {
      throw ApiError.forbidden("Aplicar plantillas contables requiere permiso de configuración y alcance de empresa.");
    }
    const body = applyTemplateSchema.parse(await journalJson(req));
    const result = await applyAccountingTemplate(ctx, body);
    return journalResponse(result, body.dryRun ? 200 : 201);
  } catch (error) {
    return journalError(error);
  }
}
