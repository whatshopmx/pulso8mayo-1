import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { accountingCompanySettings } from "@/lib/db/schema";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";

/**
 * GET /api/finance/accounting/mode
 *
 * Lectura ligera del modo de activación contable (`DISABLED | COMPARISON | ACTIVE`)
 * para que la navegación de Finanzas oculte por defecto la superficie de partida
 * doble a cadenas HORECA que operan con despacho contable externo.
 */
export async function GET(req: NextRequest) {
  try {
    const { ctx } = await requirePermissionApi("reports", "read", {
      classification: "FINANCIAL",
      audit: { action: "READ", req },
    });

    const [row] = await db
      .select({ mode: accountingCompanySettings.mode })
      .from(accountingCompanySettings)
      .where(eq(accountingCompanySettings.companyId, ctx.userCompanyId))
      .limit(1);

    return ApiHandler.success({
      mode: row?.mode ?? "DISABLED",
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
