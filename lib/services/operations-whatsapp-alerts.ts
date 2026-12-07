import { and, eq, inArray, ne, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, users } from "@/lib/db/schema";
import { NotificationService } from "./notification-service";
import type { OilActionRequired, OilMeasurementUnit } from "@/lib/db/schema/oil-measurements";
import type { DeliveryChannel } from "@/lib/db/schema/delivery-availability";

const OIL_UNIT_LABELS: Record<OilMeasurementUnit, string> = {
  TPM_PERCENT: "% TPM",
  TEST_STRIP_LEVEL: "tira reactiva",
  COLOR_SCALE: "escala color",
};

const DELIVERY_CHANNEL_LABELS: Record<DeliveryChannel, string> = {
  UBER_EATS: "Uber Eats",
  RAPPI: "Rappi",
  DIDI_FOOD: "DiDi Food",
  PROPIO: "Propio",
  OTRO: "Otro",
};

function resolveAppBaseUrl(): string {
  return (process.env.BETTER_AUTH_URL || process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
}

function buildDeepLink(path: string, appUrl?: string): string {
  const base = (appUrl ?? resolveAppBaseUrl()).replace(/\/$/, "");
  return base ? `${base}${path}` : path;
}

export function buildHandoffWhatsAppMessage(params: {
  branchName: string;
  outgoingShift: string;
  incomingShift: string;
  itemCount: number;
  summaryNotes?: string | null;
  appUrl?: string;
}): string {
  const link = buildDeepLink("/dashboard/operations?tab=handoff", params.appUrl);
  const notesLine = params.summaryNotes?.trim() ? `\nNotas: ${params.summaryNotes.trim()}` : "";
  return (
    `Pulso · Entrega de turno lista en ${params.branchName}\n` +
    `Traspaso: ${params.outgoingShift} → ${params.incomingShift}\n` +
    `Pendientes transferidos: ${params.itemCount}${notesLine}\n` +
    `Confirma recepción aquí: ${link}`
  );
}

export function buildOilAlertWhatsAppMessage(params: {
  branchName: string;
  stationName: string;
  readingValue: string | number;
  unit: OilMeasurementUnit;
  maxAllowedValue: string | number;
  actionRequired: OilActionRequired;
  appUrl?: string;
}): string {
  const link = buildDeepLink("/dashboard/operations?tab=inocuidad", params.appUrl);
  const unitLabel = OIL_UNIT_LABELS[params.unit] ?? params.unit;
  const actionLabel =
    params.actionRequired === "DISCARD_AND_CLEAN"
      ? "Descartar aceite y limpiar freidora"
      : "Cambiar aceite";
  return (
    `Pulso NOM-251 · Aceite fuera de rango en ${params.branchName}\n` +
    `Estación: ${params.stationName}\n` +
    `Lectura: ${params.readingValue} ${unitLabel} (límite ${params.maxAllowedValue})\n` +
    `Acción requerida: ${actionLabel}\n` +
    `Registrar recambio: ${link}`
  );
}

export function buildDeliveryOutageWhatsAppMessage(params: {
  branchName: string;
  channel: DeliveryChannel;
  reason?: string | null;
  estimatedDowntimeMinutes?: number | null;
  appUrl?: string;
}): string {
  const link = buildDeepLink("/dashboard/operations?tab=delivery", params.appUrl);
  const channelLabel = DELIVERY_CHANNEL_LABELS[params.channel] ?? params.channel;
  const duration =
    params.estimatedDowntimeMinutes !== null && params.estimatedDowntimeMinutes !== undefined
      ? `${params.estimatedDowntimeMinutes} min est.`
      : "duración sin definir";
  const reasonLine = params.reason?.trim() ? `\nMotivo: ${params.reason.trim()}` : "";
  return (
    `Pulso Alerta Delivery · ${channelLabel} pausado en ${params.branchName}\n` +
    `Tiempo: ${duration}${reasonLine}\n` +
    `Ver y reactivar canal: ${link}`
  );
}

async function resolveBranchName(companyId: string, branchId: string): Promise<string> {
  const [branch] = await db
    .select({ name: branches.name })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.companyId, companyId)))
    .limit(1);
  return branch?.name || "Sucursal";
}

async function dispatchToUsers(params: {
  userIds: string[];
  whatsappMessage: string;
  inAppTitle: string;
  inAppType: "info" | "warning" | "error";
  actionUrl: string;
  actionLabel: string;
}) {
  if (params.userIds.length === 0) return;
  await Promise.allSettled(
    params.userIds.flatMap((userId) => [
      NotificationService.sendWhatsAppNotification(userId, params.whatsappMessage),
      NotificationService.sendInAppNotification(userId, {
        title: params.inAppTitle,
        message: params.whatsappMessage,
        type: params.inAppType,
        actionUrl: params.actionUrl,
        actionLabel: params.actionLabel,
      }),
    ]),
  );
}

export async function notifyShiftHandoffCreated(params: {
  companyId: string;
  branchId: string;
  handedOverBy: string;
  outgoingShift: string;
  incomingShift: string;
  itemCount: number;
  summaryNotes?: string | null;
}): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const [branchName, recipients] = await Promise.all([
      resolveBranchName(params.companyId, params.branchId),
      db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.companyId, params.companyId),
            eq(users.branchId, params.branchId),
            ne(users.id, params.handedOverBy),
            inArray(users.role, ["GERENTE", "SUPERVISOR", "ADMIN", "OWNER"]),
          ),
        )
        .limit(10),
    ]);

    const message = buildHandoffWhatsAppMessage({
      branchName,
      outgoingShift: params.outgoingShift,
      incomingShift: params.incomingShift,
      itemCount: params.itemCount,
      summaryNotes: params.summaryNotes,
    });

    await dispatchToUsers({
      userIds: recipients.map((r) => r.id),
      whatsappMessage: message,
      inAppTitle: `Entrega de turno en ${branchName}`,
      inAppType: "info",
      actionUrl: "/dashboard/operations?tab=handoff",
      actionLabel: "Revisar entrega",
    });
  } catch (error) {
    console.error("[operations-whatsapp-alerts] shift handoff notify failed:", error);
  }
}

export async function notifyOilOutOfRange(params: {
  companyId: string;
  branchId: string;
  stationName: string;
  readingValue: string | number;
  unit: OilMeasurementUnit;
  maxAllowedValue: string | number;
  actionRequired: OilActionRequired;
}): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const [branchName, recipients] = await Promise.all([
      resolveBranchName(params.companyId, params.branchId),
      db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.companyId, params.companyId),
            or(
              and(eq(users.branchId, params.branchId), inArray(users.role, ["GERENTE", "SUPERVISOR"])),
              inArray(users.role, ["OWNER", "ADMIN"]),
            ),
          ),
        )
        .limit(10),
    ]);

    const message = buildOilAlertWhatsAppMessage({
      branchName,
      stationName: params.stationName,
      readingValue: params.readingValue,
      unit: params.unit,
      maxAllowedValue: params.maxAllowedValue,
      actionRequired: params.actionRequired,
    });

    await dispatchToUsers({
      userIds: recipients.map((r) => r.id),
      whatsappMessage: message,
      inAppTitle: `Aceite fuera de rango · ${branchName}`,
      inAppType: "error",
      actionUrl: "/dashboard/operations?tab=inocuidad",
      actionLabel: "Atender aceite",
    });
  } catch (error) {
    console.error("[operations-whatsapp-alerts] oil alert notify failed:", error);
  }
}

export async function notifyDeliveryOutageThreshold(params: {
  companyId: string;
  branchId: string;
  channel: DeliveryChannel;
  reason?: string | null;
  estimatedDowntimeMinutes?: number | null;
}): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    const [branchName, recipients] = await Promise.all([
      resolveBranchName(params.companyId, params.branchId),
      db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.companyId, params.companyId),
            or(
              inArray(users.role, ["OWNER", "ADMIN"]),
              and(eq(users.branchId, params.branchId), eq(users.role, "GERENTE")),
            ),
          ),
        )
        .limit(10),
    ]);

    const message = buildDeliveryOutageWhatsAppMessage({
      branchName,
      channel: params.channel,
      reason: params.reason,
      estimatedDowntimeMinutes: params.estimatedDowntimeMinutes,
    });

    await dispatchToUsers({
      userIds: recipients.map((r) => r.id),
      whatsappMessage: message,
      inAppTitle: `Canal delivery pausado · ${branchName}`,
      inAppType: "warning",
      actionUrl: "/dashboard/operations?tab=delivery",
      actionLabel: "Revisar delivery",
    });
  } catch (error) {
    console.error("[operations-whatsapp-alerts] delivery alert notify failed:", error);
  }
}
