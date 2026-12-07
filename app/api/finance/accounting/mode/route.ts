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
      .select({
        mode: accountingCompanySettings.mode,
        reviewEnabled: accountingCompanySettings.reviewEnabled,
        postingEnabled: accountingCompanySettings.postingEnabled,
        openingDate: accountingCompanySettings.openingDate,
        activatedAt: accountingCompanySettings.activatedAt,
        disabledAt: accountingCompanySettings.disabledAt,
        disableReason: accountingCompanySettings.disableReason,
      })
      .from(accountingCompanySettings)
      .where(eq(accountingCompanySettings.companyId, ctx.userCompanyId))
      .limit(1);

    const mode = row?.mode ?? "DISABLED";
    const envReviewEnabled = process.env.ACCOUNTING_REVIEW_ENABLED === "1";
    const envPostingEnabled = process.env.ACCOUNTING_POSTING_ENABLED === "1";
    const uiVisible = (mode === "COMPARISON" || mode === "ACTIVE") && envReviewEnabled;

    return ApiHandler.success({
      mode,
      reviewEnabled: row?.reviewEnabled ?? false,
      postingEnabled: row ? row.mode !== "DISABLED" && row.postingEnabled : false,
      openingDate: row?.openingDate ?? null,
      activatedAt: row?.activatedAt ?? null,
      disabledAt: row?.disabledAt ?? null,
      disableReason: row?.disableReason ?? null,
      envReviewEnabled,
      envPostingEnabled,
      uiVisible,
    });
  } catch (error) {
    return ApiHandler.error(error);
  }
}
