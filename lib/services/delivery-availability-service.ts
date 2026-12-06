/**
 * OPE-04 — Servicio de registro manual de disponibilidad delivery por canal
 * (`UBER_EATS`, `RAPPI`, `DIDI_FOOD`, `PROPIO`, `OTRO`).
 *
 * Nunca afirma control remoto de plataforma externa (`controlMode = 'MANUAL_REPORTED'`).
 * Genera alerta en `exceptions` al superar el umbral de tiempo o frecuencia OFFLINE.
 */
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, deliveryChannelAvailability } from "@/lib/db/schema";
import type {
  DeliveryAvailabilityStatus,
  DeliveryChannel,
} from "@/lib/db/schema/delivery-availability";
import { ApiError } from "@/lib/api/error";
import { ExceptionService } from "./exception-service";
import { evaluateDeliveryAvailabilityEvent } from "./delivery-availability-rules";

export const DELIVERY_AVAILABILITY_SUBJECT_TYPE = "delivery_availability" as const;

export async function recordDeliveryAvailability(params: {
  companyId: string;
  branchId: string;
  channel: DeliveryChannel;
  status: DeliveryAvailabilityStatus;
  reason?: string | null;
  estimatedDowntimeMinutes?: number | null;
  recordedBy: string;
  recordedAt?: Date;
}) {
  const now = params.recordedAt ?? new Date();
  const since24h = new Date(now.getTime() - 24 * 3_600_000);

  return db.transaction(async (tx) => {
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, params.branchId), eq(branches.companyId, params.companyId)))
      .limit(1);
    if (!branch) throw ApiError.notFound("Sucursal no encontrada para la empresa.");

    const [recentRow] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(deliveryChannelAvailability)
      .where(
        and(
          eq(deliveryChannelAvailability.companyId, params.companyId),
          eq(deliveryChannelAvailability.branchId, params.branchId),
          eq(deliveryChannelAvailability.channel, params.channel),
          eq(deliveryChannelAvailability.status, "OFFLINE"),
          gte(deliveryChannelAvailability.recordedAt, since24h),
        ),
      );

    const evalRes = evaluateDeliveryAvailabilityEvent({
      channel: params.channel,
      status: params.status,
      reason: params.reason,
      estimatedDowntimeMinutes: params.estimatedDowntimeMinutes,
      recentOfflineEvents24h: Number(recentRow?.count ?? 0),
    });
    if ("error" in evalRes) {
      throw ApiError.badRequest(evalRes.error);
    }

    const { evaluation } = evalRes;

    const [inserted] = await tx
      .insert(deliveryChannelAvailability)
      .values({
        companyId: params.companyId,
        branchId: params.branchId,
        channel: params.channel,
        status: params.status,
        reason: params.reason?.trim() || null,
        controlMode: evaluation.controlMode,
        estimatedDowntimeMinutes: params.estimatedDowntimeMinutes ?? null,
        thresholdAlertTriggered: evaluation.thresholdAlertTriggered,
        recordedBy: params.recordedBy,
        recordedAt: now,
      })
      .returning();

    if (evaluation.thresholdAlertTriggered && evaluation.alertReason) {
      try {
        const raised = await ExceptionService.raise(
          {
            companyId: params.companyId,
            branchId: params.branchId,
            domain: "operacion",
            qsrCategory: "DINERO",
            severity: evaluation.severity,
            subjectType: DELIVERY_AVAILABILITY_SUBJECT_TYPE,
            subjectId: inserted.id,
            reason: evaluation.alertReason,
            actionMeta: {
              type: "REVIEW_DELIVERY_CHANNEL",
              label: "Revisar disponibilidad delivery",
              url: "/dashboard/operations",
            },
            metadata: {
              channel: params.channel,
              status: params.status,
              reason: params.reason?.trim() || null,
              controlMode: "MANUAL_REPORTED",
              remoteControlVerified: false,
              estimatedDowntimeMinutes: params.estimatedDowntimeMinutes ?? null,
            },
          },
          tx,
        );
        const [linked] = await tx
          .update(deliveryChannelAvailability)
          .set({ alertExceptionId: raised.id })
          .where(eq(deliveryChannelAvailability.id, inserted.id))
          .returning();
        return { record: linked, evaluation };
      } catch {
        // Conserva thresholdAlertTriggered=true aunque la tabla de excepciones no exista en un entorno mínimo.
      }
    }

    return { record: inserted, evaluation };
  });
}

export async function listDeliveryAvailability(params: {
  companyId: string;
  branchId?: string;
  channel?: DeliveryChannel;
  limit?: number;
}) {
  const conditions = [eq(deliveryChannelAvailability.companyId, params.companyId)];
  if (params.branchId) conditions.push(eq(deliveryChannelAvailability.branchId, params.branchId));
  if (params.channel) conditions.push(eq(deliveryChannelAvailability.channel, params.channel));

  const rows = await db
    .select({
      record: deliveryChannelAvailability,
      branchName: branches.name,
    })
    .from(deliveryChannelAvailability)
    .leftJoin(branches, eq(deliveryChannelAvailability.branchId, branches.id))
    .where(and(...conditions))
    .orderBy(desc(deliveryChannelAvailability.recordedAt))
    .limit(Math.min(200, Math.max(1, params.limit ?? 50)));

  return rows.map((r) => ({
    ...r.record,
    branchName: r.branchName ?? null,
  }));
}
