import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { hasActorPermission, hasFunctionalActorPermission, hasPermission } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/branch-scope";
import {
  approvePaymentRequest,
  createOrGetPaymentRequest,
  listPaymentRequests,
  recordPaymentRequestExecution,
} from "@/lib/services/payment-request-service";

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CREATE"),
    branchId: z.string().uuid().nullable().optional(),
    obligationType: z.enum(["INVOICE", "EXPENSE", "PAYROLL", "SERVICE_ORDER", "OTHER"]),
    obligationId: z.string().min(1).max(160),
    description: z.string().min(1).max(300),
    totalAmountCents: z.number().int().positive(),
    currency: z.string().length(3).optional(),
  }),
  z.object({
    action: z.literal("APPROVE"),
    requestId: z.string().uuid(),
    reason: z.string().max(500).optional(),
  }),
  z.object({
    action: z.literal("EXECUTE"),
    requestId: z.string().uuid(),
    amountCents: z.number().int().positive(),
    paymentRunId: z.string().uuid().nullable().optional(),
  }),
]);

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (
    !hasActorPermission(
      { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
      "financial-summary",
      "read",
      { requireFunctionalProfile: auth.user.functionalProfile !== undefined },
    )
  ) {
    throw ApiError.forbidden("No tienes permisos para consultar solicitudes de pago.");
  }
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ requests: [] });
  }
  const requests = await listPaymentRequests({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
  });
  return ApiHandler.success({ requests });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  const hasFunctionalProfile =
    auth.user.role === "ADMIN" && auth.user.functionalProfile !== undefined;

  if (!hasFunctionalProfile && !hasPermission(auth.user.role, "financial-summary", "read")) {
    throw ApiError.forbidden("No tienes permisos para operar solicitudes de pago.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Parámetros de solicitud de pago inválidos.", {
      issues: parsed.error.issues,
    });
  }
  const data = parsed.data;
  if (hasFunctionalProfile) {
    const allowed =
      data.action === "CREATE"
        ? hasFunctionalActorPermission(
            { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
            "treasury",
            "create",
          )
        : data.action === "APPROVE"
          ? hasFunctionalActorPermission(
              { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
              "expenses",
              "approve",
            )
          : hasFunctionalActorPermission(
              { role: auth.user.role, functionalProfile: auth.user.functionalProfile },
              "treasury",
              "execute_payment",
            );
    if (!allowed) {
      throw ApiError.forbidden("No tienes permisos para operar solicitudes de pago.");
    }
  }
  if (data.action === "CREATE") {
    const res = await createOrGetPaymentRequest({
      companyId: auth.tenantId,
      branchId: data.branchId ?? null,
      obligationType: data.obligationType,
      obligationId: data.obligationId,
      description: data.description,
      totalAmountCents: data.totalAmountCents,
      currency: data.currency,
      requestedBy: auth.user.id,
    });
    return ApiHandler.success(res);
  }
  if (data.action === "APPROVE") {
    const request = await approvePaymentRequest({
      companyId: auth.tenantId,
      requestId: data.requestId,
      approvedBy: auth.user.id,
      reason: data.reason,
    });
    return ApiHandler.success({ request });
  }
  const request = await recordPaymentRequestExecution({
    companyId: auth.tenantId,
    requestId: data.requestId,
    amountCents: data.amountCents,
    paymentRunId: data.paymentRunId ?? null,
  });
  return ApiHandler.success({ request });
});
