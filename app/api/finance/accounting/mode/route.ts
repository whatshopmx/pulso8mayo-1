import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { accountingCompanySettings } from "@/lib/db/schema";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { activateCompanyPilot, disableCompanyPilot } from "@/lib/services/accounting/activation-service";
import { journalError, journalJson, journalPrincipal, journalResponse } from "@/lib/services/accounting/journal-http";

const modeMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ACTIVATE"),
    mode: z.enum(["COMPARISON", "ACTIVE"]).default("COMPARISON"),
    postingEnabled: z.boolean().default(true),
    reviewEnabled: z.boolean().default(true),
    requireOpening: z.boolean().default(true),
  }).strict(),
  z.object({
    action: z.literal("DISABLE"),
    reason: z.string().trim().min(5, "Indica el motivo de desactivación (mínimo 5 caracteres).").max(500),
  }).strict(),
]);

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

export async function POST(req: NextRequest) {
  try {
    const ctx = await journalPrincipal(req, "publish", { allowDisabledMode: true });
    const body = modeMutationSchema.parse(await journalJson(req));
    const saved = body.action === "ACTIVATE"
      ? await activateCompanyPilot(ctx, {
          mode: body.mode,
          postingEnabled: body.postingEnabled,
          reviewEnabled: body.reviewEnabled,
          requireOpening: body.requireOpening,
        })
      : await disableCompanyPilot(ctx, { reason: body.reason });
    return journalResponse(saved, 200);
  } catch (error) {
    return journalError(error);
  }
}
