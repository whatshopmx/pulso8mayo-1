import { NextRequest } from "next/server";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { ApiError, isApiError } from "@/lib/api/error";
import { TreasuryService } from "@/lib/services/treasury-service";
import { resolveBranchScope } from "@/lib/branch-scope";
import { db } from "@/lib/db";
import { paymentRuns } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const { ctx } = await requirePermissionApi("reports", "read", {
      classification: "FINANCIAL",
      audit: { action: "READ", req },
    });

    const companyId = ctx.userCompanyId;
    const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, null);
    if (scope.kind === "NONE") {
      return ApiHandler.success({ paymentRuns: [], recurringContracts: [] });
    }

    const [allRuns, allContracts] = await Promise.all([
      TreasuryService.getPaymentRuns(companyId),
      TreasuryService.getRecurringContracts(companyId),
    ]);

    const scopedRuns =
      scope.kind === "BRANCH"
        ? allRuns.filter((r) => r.branchId === scope.branchId)
        : allRuns;
    const scopedContracts =
      scope.kind === "BRANCH"
        ? allContracts.filter((c) => c.branchId === scope.branchId)
        : allContracts;

    return ApiHandler.success({
      paymentRuns: scopedRuns,
      recurringContracts: scopedContracts,
    });
  } catch (error: unknown) {
    if (isApiError(error)) return ApiHandler.error(error, error.statusCode);
    return ApiHandler.error(error);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { ctx } = await requirePermissionApi("reports", "create", {
      classification: "FINANCIAL",
      audit: { action: "UPDATE", req },
    });

    const companyId = ctx.userCompanyId;
    const userId = ctx.userId;
    const body = await req.json();

    if (body.action === "CREATE_PAYMENT_RUN") {
      const { title, runDate, branchId, items, sourceBankAccountId } = body.payload;
      const scope = resolveBranchScope(ctx.userRole, ctx.userBranchId, branchId && branchId !== "ALL" ? branchId : null);
      if (scope.kind === "NONE") {
        throw ApiError.forbidden("Tu usuario no tiene una sucursal asignada para crear corridas.");
      }
      const effectiveBranchId =
        scope.kind === "BRANCH" ? scope.branchId : branchId && branchId !== "ALL" ? branchId : null;
      const cleanSourceBankId =
        sourceBankAccountId && sourceBankAccountId !== "none" ? sourceBankAccountId : null;

      const run = await TreasuryService.createPaymentRun(
        companyId,
        title,
        new Date(runDate),
        userId,
        effectiveBranchId,
        cleanSourceBankId
      );

      if (Array.isArray(items) && items.length > 0) {
        try {
          for (const it of items) {
            await TreasuryService.addItemToRun({
              paymentRunId: run.id,
              companyId,
              itemType: it.itemType,
              referenceId: it.referenceId,
              amountCents: it.amountCents,
              notes: it.notes,
            });
          }
        } catch (itemError) {
          // Evitar corridas borrador huérfanas a medias si falla alguna partida inicial.
          await db
            .delete(paymentRuns)
            .where(and(eq(paymentRuns.id, run.id), eq(paymentRuns.companyId, companyId)))
            .catch(() => {});
          throw itemError;
        }
      }

      return ApiHandler.success({ run });
    }

    if (body.action === "CREATE_RECURRING_CONTRACT") {
      const {
        branchId,
        supplierId,
        title,
        contractType,
        baseAmountCents,
        startDate,
        paymentFrequency,
        varianceTolerancePercent,
        varianceToleranceBelowPercent,
      } = body.payload;

      // Las tolerancias viajan desde el formulario. Antes no existían en el
      // payload y la columna quedaba siempre en su 10% por omisión, así que un
      // recibo de CFE de temporada alta se reportaba como excepción de control
      // interno mes con mes sin que nadie pudiera ajustar el umbral.
      const contract = await TreasuryService.createRecurringContract({
        companyId,
        branchId: branchId || null,
        supplierId,
        title,
        contractType,
        baseAmountCents,
        startDate: new Date(startDate),
        userId,
        paymentFrequency: paymentFrequency || "MONTHLY",
        varianceTolerancePercent,
        varianceToleranceBelowPercent,
      });
      return ApiHandler.success({ contract });
    }

    return ApiHandler.error(ApiError.badRequest("Invalid action"));
  } catch (error: unknown) {
    if (isApiError(error)) return ApiHandler.error(error, error.statusCode);
    return ApiHandler.error(error);
  }
}
