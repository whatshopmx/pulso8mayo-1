import { NextRequest } from "next/server";
import { z } from "zod";
import { withTenantAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { enforceBranchScope, resolveBranchScope } from "@/lib/branch-scope";
import {
  listDeliveryAvailability,
  recordDeliveryAvailability,
} from "@/lib/services/delivery-availability-service";
import { notifyDeliveryOutageThreshold } from "@/lib/services/operations-whatsapp-alerts";
import type { DeliveryChannel } from "@/lib/db/schema/delivery-availability";

const postSchema = z.object({
  branchId: z.string().uuid(),
  channel: z.enum(["UBER_EATS", "RAPPI", "DIDI_FOOD", "PROPIO", "OTRO"]),
  status: z.enum(["ONLINE", "OFFLINE"]),
  reason: z.string().max(500).nullable().optional(),
  estimatedDowntimeMinutes: z.number().int().min(0).max(10080).nullable().optional(),
});

export const GET = withTenantAuth(async (req: NextRequest, { auth }) => {
  const { searchParams } = new URL(req.url);
  const requestedBranchId = searchParams.get("branchId") || undefined;
  const channel = (searchParams.get("channel") || undefined) as DeliveryChannel | undefined;

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, requestedBranchId);
  if (scope.kind === "NONE") {
    return ApiHandler.success({ records: [], remoteControlVerified: false });
  }

  const records = await listDeliveryAvailability({
    companyId: auth.tenantId,
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
    channel,
  });

  return ApiHandler.success({
    records,
    controlMode: "MANUAL_REPORTED",
    remoteControlVerified: false,
  });
});

export const POST = withTenantAuth(async (req: NextRequest, { auth }) => {
  if (auth.user.role === "READONLY") {
    throw ApiError.forbidden("Los usuarios de solo lectura no pueden registrar disponibilidad delivery.");
  }
  const raw = await req.json().catch(() => null);
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    throw ApiError.badRequest("Registro de disponibilidad delivery inválido.", {
      issues: parsed.error.issues,
    });
  }

  const data = parsed.data;
  const effectiveBranchId = enforceBranchScope(auth.user.role, auth.user.branchId, data.branchId);
  if (!effectiveBranchId || effectiveBranchId !== data.branchId) {
    throw ApiError.forbidden("Solo puedes registrar disponibilidad delivery en tu sucursal.");
  }

  const result = await recordDeliveryAvailability({
    companyId: auth.tenantId,
    branchId: effectiveBranchId,
    channel: data.channel,
    status: data.status,
    reason: data.reason ?? null,
    estimatedDowntimeMinutes: data.estimatedDowntimeMinutes ?? null,
    recordedBy: auth.user.id,
  });

  if (result?.evaluation?.thresholdAlertTriggered) {
    void notifyDeliveryOutageThreshold({
      companyId: auth.tenantId,
      branchId: effectiveBranchId,
      channel: data.channel,
      reason: data.reason ?? null,
      estimatedDowntimeMinutes: data.estimatedDowntimeMinutes ?? null,
    });
  }

  return ApiHandler.success({
    ...result,
    controlMode: "MANUAL_REPORTED",
    remoteControlVerified: false,
  });
});
