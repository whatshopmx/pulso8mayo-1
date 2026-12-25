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
  durationMinutes?: number | null; // Legacy; never used as downtime
  actualDurationMinutes?: number | null;
  estimatedDurationMinutes?: number | null;
  downtimeMinutes?: number | null;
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
  totalDowntimeMinutes: number | null;
  recentDowntimeMinutes: number | null;
  downtimeMeasuredOrders: number;
  unmeasuredDowntimeOrders: number;
  downtimeCoverage: number | null;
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
  const windowDays = Number.isInteger(params.recurrenceWindowDays) && params.recurrenceWindowDays! >= 7 && params.recurrenceWindowDays! <= 365 ? params.recurrenceWindowDays! : 90;
  const now = params.now ?? new Date();
  const cutoff = now.getTime() - windowDays * 86400000;
  const recordDate = (r: MaintenanceHistoryRecordInput) => toDate(r.completedDate ?? r.scheduledDate);
  const completed = params.records.filter(r => r.status === "COMPLETED" && recordDate(r) && recordDate(r)!.getTime() <= now.getTime());
  const validMeasurement = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2147483647;
  let measured = 0, downtime = 0, recentMeasured = 0, recentDowntime = 0;
  let totalCostCents = 0, correctiveOrEmergencyCount = 0, recentRecurrenceCount = 0;
  for (const r of completed) {
    const recent = recordDate(r)!.getTime() >= cutoff;
    if (validMeasurement(r.downtimeMinutes)) {
      measured++; downtime += r.downtimeMinutes;
      if (recent) { recentMeasured++; recentDowntime += r.downtimeMinutes; }
    }
    totalCostCents += recordCostCents(r);
    if (CORRECTIVE_TYPES.has(r.maintenanceType)) {
      correctiveOrEmergencyCount++;
      if (recent) recentRecurrenceCount++;
    }
  }
  const purchasePriceCents = typeof params.purchasePriceCents === "number" && params.purchasePriceCents > 0 ? Math.round(params.purchasePriceCents) : null;
  const costToPurchaseRatio = purchasePriceCents === null || !completed.length ? null : Math.round(totalCostCents / purchasePriceCents * 10000) / 10000;
  const totalDowntimeMinutes = measured ? downtime : null;
  const recentDowntimeMinutes = recentMeasured ? recentDowntime : null;
  const result = {
    equipmentId: params.equipmentId, totalOrders: params.records.length, completedOrders: completed.length,
    correctiveOrEmergencyCount, recentRecurrenceCount, recurrenceWindowDays: windowDays,
    totalDowntimeMinutes, recentDowntimeMinutes, downtimeMeasuredOrders: measured,
    unmeasuredDowntimeOrders: completed.length - measured, downtimeCoverage: completed.length ? measured / completed.length : null,
    totalCostCents, purchasePriceCents, costToPurchaseRatio,
  };
  if (!completed.length) return { ...result, recommendation: "INSUFFICIENT_HISTORY", reasons: ["No existen ?rdenes completadas con fecha v?lida hasta hoy; se requiere historial real antes de emitir una recomendaci?n."] };
  const coverage = measured ? downtime + " min medidos en " + measured + "/" + completed.length + " ?rdenes completadas" : "Indisponibilidad desconocida: no hay mediciones registradas";
  const reasons = [coverage + ". Se excluyen estimaciones y duraciones legadas sin procedencia."];
  const highCost = costToPurchaseRatio !== null && costToPurchaseRatio >= 0.5;
  const chronic = recentRecurrenceCount >= 4 || (recentRecurrenceCount >= 3 && recentDowntime !== null && recentDowntime >= 240);
  let recommendation: MaintenanceRecommendation = "MAINTAIN";
  if (highCost || chronic) {
    recommendation = "REPLACE";
    if (highCost) reasons.push("El costo acumulado alcanza " + (costToPurchaseRatio! * 100).toFixed(1) + "% del precio de compra; umbral de reemplazo: 50%.");
    if (chronic) reasons.push("Reincidencia cr?tica: " + recentRecurrenceCount + " fallas en los ?ltimos " + windowDays + " d?as, con " + (recentDowntimeMinutes === null ? "indisponibilidad desconocida" : recentDowntimeMinutes + " min medidos en ese per?odo") + ". Umbral: 4 fallas o 3 con al menos 240 min medidos.");
  } else if (recentRecurrenceCount >= 1 || (costToPurchaseRatio !== null && costToPurchaseRatio >= 0.25)) {
    recommendation = "REPAIR";
    if (recentRecurrenceCount) reasons.push("Registra " + recentRecurrenceCount + " correctivo(s)/emergencia en los ?ltimos " + windowDays + " d?as; evaluar con el estado operativo actual.");
    if (costToPurchaseRatio !== null && costToPurchaseRatio >= 0.25) reasons.push("Costo acumulado: " + (costToPurchaseRatio * 100).toFixed(1) + "% del precio de compra; umbral de revisi?n: 25%, reemplazo: 50%.");
  } else reasons.push("No hay reincidencias en los ?ltimos " + windowDays + " d?as ni se alcanz? el umbral de costo del 25%. Mantener el plan preventivo.");
  return { ...result, recommendation, reasons };
}
