import { and, asc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branchEquipments, equipmentAlerts, equipmentMaintenanceHistory as history, equipmentMaintenanceSchedules as schedules } from "@/lib/db/schema/equipment";
import { ApiError } from "@/lib/api/error";
import { isDeepStrictEqual } from "node:util";
import { resolveNextScheduledOccurrence, type MaintenanceFrequency, type NextOccurrenceAnchor } from "./maintenance-schedule-rules";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const OPEN_MAINTENANCE_STATES = ["SCHEDULED", "IN_PROGRESS", "OVERDUE"] as const;

/** All lifecycle writers lock the asset before schedules/history. */
export async function lockMaintenanceEquipment(tx: Tx, equipmentId: string, companyId: string, branchId?: string) {
  const [asset] = await tx.select().from(branchEquipments).where(and(
    eq(branchEquipments.id, equipmentId), eq(branchEquipments.companyId, companyId),
  )).for("update");
  if (!asset) throw ApiError.notFound("Equipo no encontrado.");
  if (branchId && asset.branchId !== branchId) throw ApiError.forbidden("El equipo pertenece a otra sucursal.");
  return asset;
}

export function assertEquipmentOperable(status: string) {
  if (status === "DISPOSED") throw ApiError.conflict("El equipo está dado de baja.");
}

/** Caller holds the asset lock. Open orders take part even when overdue. */
export async function syncNextMaintenanceDate(tx: Tx, equipmentId: string, companyId: string) {
  const [pending] = await tx.select({ date: history.scheduledDate }).from(history).where(and(
    eq(history.companyId, companyId), eq(history.equipmentId, equipmentId),
    inArray(history.status, [...OPEN_MAINTENANCE_STATES]),
  )).orderBy(asc(history.scheduledDate)).limit(1);
  const [upcoming] = await tx.select({ date: schedules.nextScheduledDate }).from(schedules).where(and(
    eq(schedules.companyId, companyId), eq(schedules.equipmentId, equipmentId),
    eq(schedules.isActive, true), isNotNull(schedules.nextScheduledDate),
  )).orderBy(asc(schedules.nextScheduledDate)).limit(1);
  const dates = [pending?.date, upcoming?.date].filter((date): date is Date => date != null);
  const next = dates.length ? new Date(Math.min(...dates.map(date => date.getTime()))) : null;
  await tx.update(branchEquipments).set({ nextMaintenanceDate: next, updatedAt: new Date() }).where(and(
    eq(branchEquipments.id, equipmentId), eq(branchEquipments.companyId, companyId),
  ));
  return next;
}

export interface MaintenanceCompletionInput {
  workPerformed: string;
  durationMinutes?: number | null;
  actualDurationMinutes?: number | null;
  downtimeMinutes?: number | null;
  partsCost?: number | null;
  laborCost?: number | null;
  totalCost?: number | null;
  tasksCompleted?: unknown[];
  partsUsed?: unknown[];
  findings?: string;
  recommendations?: string;
  nextMaintenanceDate?: Date;
  beforePhotos?: string[];
  afterPhotos?: string[];
  documents?: string[];
  signatureUrl?: string;
  approvedBy?: string;
}

const evidenceFields = ["tasksCompleted", "partsUsed", "findings", "recommendations", "beforePhotos", "afterPhotos", "documents", "signatureUrl", "approvedBy"] as const;
const maxCents = 2_147_483_647;

export async function completeEquipmentMaintenance(params: MaintenanceCompletionInput & {
  companyId: string; orderId: string; actorId: string; branchId?: string;
  completedDate?: Date; anchorMode?: NextOccurrenceAnchor;
}) {
  const workPerformed = params.workPerformed.trim();
  if (!params.actorId?.trim()) throw ApiError.badRequest("El cierre requiere un actor autenticado.");
  if (!workPerformed) throw ApiError.badRequest("Describe el trabajo realizado.");
  for (const key of ["partsCost", "laborCost", "totalCost", "durationMinutes", "actualDurationMinutes", "downtimeMinutes"] as const) {
    const value = params[key];
    if (value != null && (!Number.isInteger(value) || value < 0 || value > maxCents)) throw ApiError.badRequest(`Valor inválido en ${key}.`);
  }
  if (params.durationMinutes !== undefined && params.actualDurationMinutes !== undefined && params.durationMinutes !== params.actualDurationMinutes) {
    throw ApiError.badRequest("La duración de compatibilidad y la intervención real no coinciden.");
  }
  const actualDurationMinutes = params.actualDurationMinutes !== undefined ? params.actualDurationMinutes : params.durationMinutes ?? null;
  const completedDate = params.completedDate ?? new Date();
  if (Number.isNaN(completedDate.getTime()) || (params.nextMaintenanceDate && Number.isNaN(params.nextMaintenanceDate.getTime()))) {
    throw ApiError.badRequest("Fecha de mantenimiento inválida.");
  }
  return db.transaction(async tx => {
    // Discovery is not a lock: re-read after acquiring the common asset lock.
    const [ref] = await tx.select({ equipmentId: history.equipmentId }).from(history).where(and(
      eq(history.id, params.orderId), eq(history.companyId, params.companyId),
    ));
    if (!ref) throw ApiError.notFound("Orden de mantenimiento no encontrada.");
    const asset = await lockMaintenanceEquipment(tx, ref.equipmentId, params.companyId, params.branchId);
    const [order] = await tx.select().from(history).where(and(
      eq(history.id, params.orderId), eq(history.companyId, params.companyId), eq(history.equipmentId, asset.id),
    )).for("update");
    if (!order) throw ApiError.notFound("Orden de mantenimiento no encontrada.");
    if (order.branchId !== asset.branchId) throw ApiError.conflict("La orden no corresponde a la sucursal del equipo.");

    if (order.status === "COMPLETED") {
      if (order.workPerformed !== workPerformed) throw ApiError.conflict("El mantenimiento ya fue cerrado con datos distintos.");
      for (const key of [...evidenceFields, "durationMinutes", "actualDurationMinutes", "downtimeMinutes", "partsCost", "laborCost", "totalCost"] as const) {
        if (params[key] !== undefined && !isDeepStrictEqual(order[key], params[key])) throw ApiError.conflict("El mantenimiento ya fue cerrado con datos distintos.");
      }
      if ((params.completedDate && order.completedDate?.getTime() !== params.completedDate.getTime()) ||
          (params.nextMaintenanceDate && order.nextMaintenanceDate?.getTime() !== params.nextMaintenanceDate.getTime())) {
        throw ApiError.conflict("El mantenimiento ya fue cerrado con fechas distintas.");
      }
      return { order, nextScheduledDate: asset.nextMaintenanceDate };
    }
    assertEquipmentOperable(asset.status);
    if (!OPEN_MAINTENANCE_STATES.includes(order.status as typeof OPEN_MAINTENANCE_STATES[number])) throw ApiError.conflict("Esta orden no puede cerrarse.");

    const hasBreakdown = params.partsCost !== undefined || params.laborCost !== undefined || order.partsCost !== null || order.laborCost !== null;
    const partsCost = params.partsCost !== undefined ? params.partsCost : order.partsCost;
    const laborCost = params.laborCost !== undefined ? params.laborCost : order.laborCost;
    const sum = (partsCost ?? 0) + (laborCost ?? 0);
    const totalCost = params.totalCost !== undefined ? params.totalCost : hasBreakdown ? sum : order.totalCost;
    if ([partsCost, laborCost, totalCost].some(value => value !== null && (!Number.isInteger(value) || value < 0 || value > maxCents))) {
      throw ApiError.badRequest("Corrige los costos inválidos del mantenimiento antes de cerrarlo.");
    }
    if (sum > maxCents || (hasBreakdown && totalCost !== sum)) throw ApiError.badRequest("El total debe coincidir con refacciones más mano de obra.");

    let orderNextDate: Date | null = params.nextMaintenanceDate ?? null;
    if (order.scheduleId) {
      if (params.nextMaintenanceDate) throw ApiError.badRequest("La siguiente fecha recurrente la determina la programación.");
      const [schedule] = await tx.select().from(schedules).where(and(
        eq(schedules.id, order.scheduleId), eq(schedules.companyId, params.companyId), eq(schedules.equipmentId, asset.id),
      )).for("update");
      if (!schedule) throw ApiError.conflict("La programación de esta orden no está disponible.");
      const resolved = resolveNextScheduledOccurrence({ scheduledDate: order.scheduledDate, completedDate,
        frequency: schedule.frequency as MaintenanceFrequency, customDays: schedule.customDays,
        effectiveUntil: schedule.effectiveUntil, anchorMode: params.anchorMode ?? "SCHEDULED_DATE" });
      // A later occurrence may already have been generated. Never rewind its cursor
      // or deactivate it because an older occurrence was completed late.
      const [laterOccurrence] = await tx.select({ id: history.id }).from(history).where(and(
        eq(history.companyId, params.companyId), eq(history.equipmentId, asset.id),
        eq(history.scheduleId, schedule.id), gt(history.scheduledDate, order.scheduledDate),
      )).limit(1);
      const canReanchor = params.anchorMode === "COMPLETED_DATE" && !laterOccurrence &&
        (!resolved.nextDate || !schedule.nextScheduledDate || resolved.nextDate >= schedule.nextScheduledDate);
      const advances = schedule.isActive && (!schedule.nextScheduledDate ||
        schedule.nextScheduledDate.getTime() <= order.scheduledDate.getTime() || canReanchor);
      if (advances) {
        await tx.update(schedules).set({ nextScheduledDate: resolved.nextDate,
          isActive: !resolved.deactivate, updatedAt: new Date(), updatedBy: params.actorId }).where(eq(schedules.id, schedule.id));
      }
      orderNextDate = advances ? resolved.nextDate : schedule.nextScheduledDate;
    } else if (params.nextMaintenanceDate) {
      if (params.nextMaintenanceDate.getTime() <= completedDate.getTime()) throw ApiError.badRequest("La siguiente visita debe ser posterior al cierre.");
      await tx.insert(history).values({ equipmentId: asset.id, companyId: asset.companyId, branchId: asset.branchId,
        maintenanceType: order.maintenanceType, scheduledDate: params.nextMaintenanceDate, status: "SCHEDULED",
        description: `Seguimiento de mantenimiento: ${order.description}`, createdBy: params.actorId });
    }

    const evidence = Object.fromEntries(evidenceFields.filter(key => params[key] !== undefined).map(key => [key, params[key]]));
    const [updated] = await tx.update(history).set({ ...evidence, status: "COMPLETED", workPerformed,
      completedDate, durationMinutes: actualDurationMinutes, actualDurationMinutes, downtimeMinutes: params.downtimeMinutes ?? null, partsCost, laborCost, totalCost,
      nextMaintenanceDate: orderNextDate, updatedBy: params.actorId, updatedAt: new Date(),
    }).where(eq(history.id, order.id)).returning();
    await tx.update(branchEquipments).set({
      lastMaintenanceDate: asset.lastMaintenanceDate && asset.lastMaintenanceDate > completedDate ? asset.lastMaintenanceDate : completedDate,
      updatedBy: params.actorId,
    }).where(and(eq(branchEquipments.id, asset.id), eq(branchEquipments.companyId, params.companyId)));
    const nextScheduledDate = await syncNextMaintenanceDate(tx, asset.id, params.companyId);
    return { order: updated, nextScheduledDate };
  });
}

export async function disposeEquipment(equipmentId: string, companyId: string, actorId: string) {
  if (!actorId?.trim()) throw ApiError.badRequest("La baja requiere un actor autenticado.");
  return db.transaction(async tx => {
    const asset = await lockMaintenanceEquipment(tx, equipmentId, companyId);
    if (asset.status === "DISPOSED") return asset;
    const [running] = await tx.select({ id: history.id }).from(history).where(and(
      eq(history.companyId, companyId), eq(history.equipmentId, equipmentId), eq(history.status, "IN_PROGRESS"),
    )).limit(1);
    if (running) throw ApiError.conflict("Resuelve el mantenimiento en curso antes de dar de baja el equipo.");
    const now = new Date();
    await tx.update(schedules).set({ isActive: false, updatedBy: actorId, updatedAt: now }).where(and(
      eq(schedules.companyId, companyId), eq(schedules.equipmentId, equipmentId),
    ));
    await tx.update(history).set({ status: "CANCELLED", updatedBy: actorId, updatedAt: now,
      findings: sql`concat_ws(E'\n', ${history.findings}, 'Cancelado por baja del equipo')`,
    }).where(and(eq(history.companyId, companyId), eq(history.equipmentId, equipmentId), inArray(history.status, ["SCHEDULED", "OVERDUE"])));
    await tx.update(equipmentAlerts).set({ status: "DISMISSED", resolutionNotes: "Equipo dado de baja",
      resolvedBy: actorId, resolvedAt: now, updatedAt: now }).where(and(eq(equipmentAlerts.companyId, companyId),
      eq(equipmentAlerts.equipmentId, equipmentId), eq(equipmentAlerts.alertType, "MAINTENANCE_DUE"),
      inArray(equipmentAlerts.status, ["ACTIVE", "ACKNOWLEDGED"])));
    const [updated] = await tx.update(branchEquipments).set({ status: "DISPOSED", nextMaintenanceDate: null,
      statusReason: "Baja operativa", updatedBy: actorId, updatedAt: now,
    }).where(and(eq(branchEquipments.id, equipmentId), eq(branchEquipments.companyId, companyId))).returning();
    return updated;
  });
}
