/**
 * OPE-02 — Análisis explicable de historial de mantenimiento por equipo.
 *
 * Calcula downtime acumulado, costo total, relación costo/precio de compra,
 * reincidencia de fallas correctivas/emergencia en ventana móvil y una
 * recomendación explícita (`INSUFFICIENT_HISTORY` | `MAINTAIN` | `REPAIR` | `REPLACE`)
 * con razones trazables. Sin historial completado nunca inventa una recomendación.
 */

export type MaintenanceRecommendation =
  | "INSUFFICIENT_HISTORY"
  | "MAINTAIN"
  | "REPAIR"
  | "REPLACE";

export interface MaintenanceHistoryRecordInput {
  id: string;
  maintenanceType: string;
  status: string;
  scheduledDate: Date | string;
  completedDate?: Date | string | null;
  durationMinutes?: number | null;
  partsCost?: number | null;
  laborCost?: number | null;
  totalCost?: number | null;
}

export interface EquipmentMaintenanceAnalytics {
  equipmentId: string;
  totalOrders: number;
  completedOrders: number;
  correctiveOrEmergencyCount: number;
  recentRecurrenceCount: number;
  recurrenceWindowDays: number;
  totalDowntimeMinutes: number;
  totalCostCents: number;
  purchasePriceCents: number | null;
  costToPurchaseRatio: number | null;
  recommendation: MaintenanceRecommendation;
  reasons: string[];
}

const CORRECTIVE_TYPES = new Set(["CORRECTIVE", "EMERGENCY"]);

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function recordCostCents(r: MaintenanceHistoryRecordInput): number {
  if (typeof r.totalCost === "number" && Number.isFinite(r.totalCost)) {
    return Math.max(0, Math.round(r.totalCost));
  }
  const parts = typeof r.partsCost === "number" && Number.isFinite(r.partsCost) ? r.partsCost : 0;
  const labor = typeof r.laborCost === "number" && Number.isFinite(r.laborCost) ? r.laborCost : 0;
  return Math.max(0, Math.round(parts + labor));
}

export function analyzeEquipmentMaintenanceHistory(params: {
  equipmentId: string;
  purchasePriceCents?: number | null;
  records: MaintenanceHistoryRecordInput[];
  recurrenceWindowDays?: number;
  now?: Date;
}): EquipmentMaintenanceAnalytics {
  const windowDays = params.recurrenceWindowDays ?? 90;
  const now = params.now ?? new Date();
  const windowCutoffMs = now.getTime() - windowDays * 86_400_000;

  const completed = params.records.filter((r) => r.status === "COMPLETED");
  const totalOrders = params.records.length;
  const completedOrders = completed.length;

  let totalDowntimeMinutes = 0;
  let totalCostCents = 0;
  let correctiveOrEmergencyCount = 0;
  let recentRecurrenceCount = 0;

  for (const r of completed) {
    if (typeof r.durationMinutes === "number" && Number.isFinite(r.durationMinutes) && r.durationMinutes > 0) {
      totalDowntimeMinutes += Math.round(r.durationMinutes);
    }
    totalCostCents += recordCostCents(r);

    if (CORRECTIVE_TYPES.has(r.maintenanceType)) {
      correctiveOrEmergencyCount++;
      const refDate = toDate(r.completedDate) ?? toDate(r.scheduledDate);
      if (refDate && refDate.getTime() >= windowCutoffMs) {
        recentRecurrenceCount++;
      }
    }
  }

  const purchasePriceCents =
    typeof params.purchasePriceCents === "number" && params.purchasePriceCents > 0
      ? Math.round(params.purchasePriceCents)
      : null;

  const costToPurchaseRatio =
    purchasePriceCents !== null
      ? Math.round((totalCostCents / purchasePriceCents) * 10000) / 10000
      : null;

  // Sin historial completado nunca se inventa una recomendación.
  if (completedOrders === 0) {
    return {
      equipmentId: params.equipmentId,
      totalOrders,
      completedOrders: 0,
      correctiveOrEmergencyCount: 0,
      recentRecurrenceCount: 0,
      recurrenceWindowDays: windowDays,
      totalDowntimeMinutes: 0,
      totalCostCents: 0,
      purchasePriceCents,
      costToPurchaseRatio: null,
      recommendation: "INSUFFICIENT_HISTORY",
      reasons: [
        "No existen órdenes de mantenimiento completadas para este equipo; se requiere historial real antes de emitir una recomendación.",
      ],
    };
  }

  const reasons: string[] = [];
  let recommendation: MaintenanceRecommendation = "MAINTAIN";

  const highCostRatio = costToPurchaseRatio !== null && costToPurchaseRatio >= 0.5;
  const chronicFailures =
    recentRecurrenceCount >= 4 || (recentRecurrenceCount >= 3 && totalDowntimeMinutes >= 240);

  if (highCostRatio || chronicFailures) {
    recommendation = "REPLACE";
    if (highCostRatio && costToPurchaseRatio !== null) {
      reasons.push(
        `El costo acumulado ($${(totalCostCents / 100).toFixed(2)}) alcanza ${(costToPurchaseRatio * 100).toFixed(1)}% del valor de compra ($${(purchasePriceCents! / 100).toFixed(2)}).`,
      );
    }
    if (chronicFailures) {
      reasons.push(
        `Reincidencia crítica: ${recentRecurrenceCount} fallas correctivas/emergencia en los últimos ${windowDays} días con ${totalDowntimeMinutes} min de downtime acumulado.`,
      );
    }
  } else if (
    correctiveOrEmergencyCount >= 1 ||
    (costToPurchaseRatio !== null && costToPurchaseRatio >= 0.25)
  ) {
    recommendation = "REPAIR";
    if (correctiveOrEmergencyCount >= 1) {
      reasons.push(
        `Registra ${correctiveOrEmergencyCount} intervención(es) correctiva(s)/emergencia (${recentRecurrenceCount} en los últimos ${windowDays} días) y ${totalDowntimeMinutes} min de downtime; aún debajo del umbral de reemplazo.`,
      );
    }
    if (costToPurchaseRatio !== null && costToPurchaseRatio >= 0.25) {
      reasons.push(
        `Costo acumulado equivale a ${(costToPurchaseRatio * 100).toFixed(1)}% del precio de compra (umbral de reemplazo: 50%).`,
      );
    }
  } else {
    recommendation = "MAINTAIN";
    reasons.push(
      `${completedOrders} mantenimiento(s) completado(s) sin fallas correctivas/emergencia, ${totalDowntimeMinutes} min de downtime y costo acumulado de $${(totalCostCents / 100).toFixed(2)}.`,
    );
  }

  return {
    equipmentId: params.equipmentId,
    totalOrders,
    completedOrders,
    correctiveOrEmergencyCount,
    recentRecurrenceCount,
    recurrenceWindowDays: windowDays,
    totalDowntimeMinutes,
    totalCostCents,
    purchasePriceCents,
    costToPurchaseRatio,
    recommendation,
    reasons,
  };
}
