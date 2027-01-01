import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermissionApi } from "@/lib/rbac/abac";
import { ApiHandler } from "@/lib/api/response";
import { ApiError, isApiError } from "@/lib/api/error";
import { TreasuryService } from "@/lib/services/treasury-service";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import { db } from "@/lib/db";
import { paymentRuns } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const requestedBranchId = searchParams.get("branchId") || undefined;
    const viewParam = searchParams.get("view");
    const view: "active" | "history" | "all" =
      viewParam === "active" || viewParam === "history" || viewParam === "all"
        ? viewParam
        : "all";
    const status = searchParams.get("status") || undefined;
    const search = searchParams.get("q") || undefined;
    const page = Number(searchParams.get("page")) || 1;
    const pageSize = Number(searchParams.get("pageSize")) || 20;

    const { ctx } = await requirePermissionApi("reports", "read", {
      classification: "FINANCIAL",
      targetBranchId: requestedBranchId && requestedBranchId !== "ALL" ? requestedBranchId : undefined,
      audit: { action: "READ", req },
    });

    const companyId = ctx.userCompanyId;
    const scope = resolveBranchScope(
      ctx.userRole,
      ctx.userBranchId,
      requestedBranchId && requestedBranchId !== "ALL" ? requestedBranchId : null
    );
    if (scope.kind === "NONE") {
      return ApiHandler.success({
        paymentRuns: [],
        pagination: { page: 1, pageSize, total: 0, totalPages: 1 },
        summary: {
          openRunsCents: 0,
          openRunsCount: 0,
          paidRunsCents: 0,
          paidRunsCount: 0,
          pendingApprovalCents: 0,
          pendingRunsCount: 0,
          readyForSpeiCount: 0,
          historyCount: 0,
        },
        recurringContracts: [],
      });
    }

    if (
      scope.kind === "BRANCH" &&
      requestedBranchId &&
      requestedBranchId !== "ALL" &&
      requestedBranchId !== scope.branchId
    ) {
      throw ApiError.forbidden("No tienes acceso a esta sucursal.");
    }

    const effectiveBranchId =
      scope.kind === "BRANCH"
        ? scope.branchId
        : requestedBranchId && requestedBranchId !== "ALL"
          ? requestedBranchId
          : null;
    if (effectiveBranchId) {
      await assertBranchOfCompany(companyId, effectiveBranchId);
    }

    const [runsResult, allContracts] = await Promise.all([
      TreasuryService.getPaymentRunsPaginated({
        companyId,
        branchId: effectiveBranchId,
        view,
        status,
        search,
        page,
        pageSize,
      }),
      TreasuryService.getRecurringContracts(companyId),
    ]);

    const scopedContracts = effectiveBranchId
      ? allContracts.filter((c) => c.branchId === effectiveBranchId)
      : allContracts;

    return ApiHandler.success({
      paymentRuns: runsResult.paymentRuns,
      pagination: runsResult.pagination,
      summary: runsResult.summary,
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
      if (scope.kind === "BRANCH" && branchId && branchId !== "ALL" && branchId !== scope.branchId) {
        throw ApiError.forbidden("No tienes acceso a esta sucursal.");
      }
      const effectiveBranchId =
        scope.kind === "BRANCH" ? scope.branchId : branchId && branchId !== "ALL" ? branchId : null;
      if (effectiveBranchId) {
        await assertBranchOfCompany(companyId, effectiveBranchId);
      }
      const cleanSourceBankId =
        sourceBankAccountId && sourceBankAccountId !== "none" ? sourceBankAccountId : null;
      const cashId = body.payload.cashSourceId;
      if (cashId != null && (!z.string().uuid().safeParse(cashId).success || cleanSourceBankId || !effectiveBranchId))
        throw ApiError.badRequest("La caja requiere una sucursal y no admite un banco simultáneo.");

      const run = await TreasuryService.createPaymentRun(
        companyId,
        title,
        new Date(runDate),
        userId,
        effectiveBranchId,
        cleanSourceBankId,
        cashId
      );

      if (Array.isArray(items) && items.length > 0) {
        try {
          for (const it of items) {
            await TreasuryService.addItemToRun({
              paymentRunId: run.id,
              allowedBranchId: effectiveBranchId,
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

      const contractScope = resolveBranchScope(
        ctx.userRole,
        ctx.userBranchId,
        branchId && branchId !== "ALL" ? branchId : null
      );
      if (contractScope.kind === "NONE") {
        throw ApiError.forbidden("Tu usuario no tiene una sucursal asignada para crear contratos.");
      }
      if (
        contractScope.kind === "BRANCH" &&
        branchId &&
        branchId !== "ALL" &&
        branchId !== contractScope.branchId
      ) {
        throw ApiError.forbidden("No tienes acceso a esta sucursal.");
      }
      const effectiveContractBranchId =
        contractScope.kind === "BRANCH"
          ? contractScope.branchId
          : branchId && branchId !== "ALL"
            ? branchId
            : null;
      if (effectiveContractBranchId) {
        await assertBranchOfCompany(companyId, effectiveContractBranchId);
      }

      // Las tolerancias viajan desde el formulario. Antes no existían en el
      // payload y la columna quedaba siempre en su 10% por omisión, así que un
      // recibo de CFE de temporada alta se reportaba como excepción de control
      // interno mes con mes sin que nadie pudiera ajustar el umbral.
      const contract = await TreasuryService.createRecurringContract({
        companyId,
        branchId: effectiveContractBranchId,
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
