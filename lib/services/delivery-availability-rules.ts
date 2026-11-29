/**
 * OPE-04 — Reglas puras para registro manual de disponibilidad delivery.
 *
 * - Exige motivo >= 4 chars al marcar `OFFLINE`.
 * - Dispara alerta por umbral cuando `estimatedDowntimeMinutes >= thresholdMinutes`
 *   (default 30 min) o cuando hay >= `maxOutages24h` (default 2) pausas en 24h.
 * - Declara explícitamente `remoteControlVerified: false` y `controlMode: "MANUAL_REPORTED"`.
 */
import type {
  DeliveryAvailabilityStatus,
  DeliveryChannel,
} from "@/lib/db/schema/delivery-availability";

export const VALID_DELIVERY_CHANNELS: readonly DeliveryChannel[] = [
  "UBER_EATS",
  "RAPPI",
  "DIDI_FOOD",
  "PROPIO",
  "OTRO",
];

export const DEFAULT_OFFLINE_ALERT_THRESHOLD_MINUTES = 30;
export const DEFAULT_MAX_OUTAGES_24H = 2;

export interface DeliveryAvailabilityEvaluation {
  controlMode: "MANUAL_REPORTED";
  remoteControlVerified: false;
  thresholdAlertTriggered: boolean;
  severity: "warning" | "high" | "critical";
  alertReason: string | null;
}

export function evaluateDeliveryAvailabilityEvent(params: {
  channel: DeliveryChannel;
  status: DeliveryAvailabilityStatus;
  reason?: string | null;
  estimatedDowntimeMinutes?: number | null;
  recentOfflineEvents24h?: number;
  thresholdMinutes?: number;
  maxOutages24h?: number;
}): { ok: true; evaluation: DeliveryAvailabilityEvaluation } | { ok: false; error: string } {
  if (!VALID_DELIVERY_CHANNELS.includes(params.channel)) {
    return { ok: false, error: `Canal de delivery inválido: ${params.channel}` };
  }
  if (params.status !== "ONLINE" && params.status !== "OFFLINE") {
    return { ok: false, error: `Estado de disponibilidad inválido: ${params.status}` };
  }
  if (params.status === "OFFLINE") {
    const trimmed = (params.reason ?? "").trim();
    if (trimmed.length < 4) {
      return {
        ok: false,
        error: "Al reportar un canal OFFLINE es obligatorio capturar el motivo (mínimo 4 caracteres).",
      };
    }
  }
  if (
    params.estimatedDowntimeMinutes !== undefined &&
    params.estimatedDowntimeMinutes !== null &&
    (!Number.isInteger(params.estimatedDowntimeMinutes) || params.estimatedDowntimeMinutes < 0)
  ) {
    return { ok: false, error: "estimatedDowntimeMinutes debe ser un entero >= 0." };
  }

  const thresholdMin = params.thresholdMinutes ?? DEFAULT_OFFLINE_ALERT_THRESHOLD_MINUTES;
  const maxOutages = params.maxOutages24h ?? DEFAULT_MAX_OUTAGES_24H;
  const downtime = params.estimatedDowntimeMinutes ?? 0;
  const outagesCount = (params.recentOfflineEvents24h ?? 0) + (params.status === "OFFLINE" ? 1 : 0);

  let thresholdAlertTriggered = false;
  let severity: "warning" | "high" | "critical" = "warning";
  let alertReason: string | null = null;

  if (params.status === "OFFLINE") {
    if (downtime >= thresholdMin * 2) {
      thresholdAlertTriggered = true;
      severity = "critical";
      alertReason = `${params.channel} reportado OFFLINE por ${downtime} min (umbral crítico ${thresholdMin * 2} min).`;
    } else if (downtime >= thresholdMin || outagesCount >= maxOutages) {
      thresholdAlertTriggered = true;
      severity = "high";
      alertReason =
        downtime >= thresholdMin
          ? `${params.channel} reportado OFFLINE por ${downtime} min (umbral ${thresholdMin} min).`
          : `${params.channel} acumula ${outagesCount} pausas OFFLINE en 24h (umbral ${maxOutages}).`;
    }
  }

  return {
    ok: true,
    evaluation: {
      controlMode: "MANUAL_REPORTED",
      remoteControlVerified: false,
      thresholdAlertTriggered,
      severity,
      alertReason,
    },
  };
}
