import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import {
  acceptShiftHandoff,
  createOrSyncShiftHandoff,
  listShiftHandoffs,
} from "@/lib/services/shift-handoff-service";
import { notifyShiftHandoffCreated } from "@/lib/services/operations-whatsapp-alerts";

const createSchema = z.object({
  branchId: z.string().uuid(),
  handoffKey: z.string().min(3).max(160),
  outgoingShift: z.string().min(1).max(60),
  incomingShift: z.string().min(1).max(60),
  summaryNotes: z.string().max(1000).nullable().optional(),
  items: z.array(
    z.object({
      itemKey: z.string().min(1).max(120),
      originType: z.enum(["WORKFLOW", "EXCEPTION", "MAINTENANCE", "MANUAL"]),
      originId: z.string().nullable().optional(),
      ownerId: z.string().min(1).optional(),
      title: z.string().min(1).max(200),
      notes: z.string().max(500).nullable().optional(),
    }),
  ),
});

const acceptSchema = z.object({
  handoffId: z.string().uuid(),
  branchId: z.string().uuid(),
  acceptanceNotes: z.string().max(500).nullable().optional(),
});

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ handoffs: [] });
  }
  const handoffs = await listShiftHandoffs({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
  });
  return ApiHandler.success({ handoffs });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (auth.user.role === "READONLY") {
    throw ApiError.forbidden("Los usuarios de solo lectura no pueden registrar entregas de turno.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Datos de entrega de turno inválidos.", {
      issues: parsed.error.issues,
    });
  }
  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(auth.user.role, auth.user.branchId, data.branchId);
  if (!effectiveBranchId || effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes registrar entregas en tu sucursal.");
  }

  const res = await createOrSyncShiftHandoff({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    handoffKey: data.handoffKey,
    outgoingShift: data.outgoingShift,
    incomingShift: data.incomingShift,
    handedOverBy: auth.user.id,
    summaryNotes: data.summaryNotes ?? null,
    items: data.items.map((item) => ({
      ...item,
      ownerId: item.ownerId?.trim() || auth.user.id,
    })),
  });

  void notifyShiftHandoffCreated({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    handedOverBy: auth.user.id,
    outgoingShift: data.outgoingShift,
    incomingShift: data.incomingShift,
    itemCount: Array.isArray(res?.items) ? res.items.length : data.items.length,
    summaryNotes: data.summaryNotes ?? null,
  });

  return ApiHandler.success(res);
});

export const PATCH = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (auth.user.role === "READONLY") {
    throw ApiError.forbidden("Los usuarios de solo lectura no pueden aceptar entregas de turno.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = acceptSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Datos de aceptación inválidos.", {
      issues: parsed.error.issues,
    });
  }
  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(auth.user.role, auth.user.branchId, data.branchId);
  if (!effectiveBranchId || effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes aceptar entregas en tu sucursal.");
  }

  const res = await acceptShiftHandoff({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    handoffId: data.handoffId,
    acceptedBy: auth.user.id,
    acceptanceNotes: data.acceptanceNotes ?? null,
  });
  return ApiHandler.success(res);
});
