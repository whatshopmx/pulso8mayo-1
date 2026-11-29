/**
 * OPE-01.a / OPE-01.b — Servicio de programación recurrente y generación
 * durable de órdenes de mantenimiento.
 *
 * Garantías:
 * - `createMaintenanceSchedule` / `updateMaintenanceSchedule` (OPE-01.a):
 *   valida frecuencia, zona, responsable (misma empresa), vigencia y pertenencia
 *   del equipo a `(companyId, branchId)`.
 * - `generateDueMaintenanceOrders` (OPE-01.b):
 *   usa bloqueo `FOR UPDATE` por programación + clave única
 *   `(company_id, schedule_id, occurrence_key)` con `ON CONFLICT DO NOTHING`
 *   para que caídas, reintentos y ejecuciones paralelas nunca pierdan ni
 *   dupliquen órdenes.
 * - `completeScheduledMaintenanceOrder`:
 *   cierra la orden y aplica la regla explícita de siguiente ocurrencia
 *   (`SCHEDULED_DATE` o `COMPLETED_DATE`), desactivando la programación si
 *   supera `effectiveUntil`.
 */
import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  branchEquipments,
  equipmentMaintenanceHistory,
  equipmentMaintenanceSchedules,
  users,
} from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import {
  buildMaintenanceOccurrenceKey,
  isScheduleDue,
  resolveNextScheduledOccurrence,
  validateMaintenanceScheduleInput,
  type MaintenanceFrequency,
  type MaintenanceType,
  type NextOccurrenceAnchor,
} from "./maintenance-schedule-rules";

export type MaintenanceScheduleRow = typeof equipmentMaintenanceSchedules.$inferSelect;
export type MaintenanceOrderRow = typeof equipmentMaintenanceHistory.$inferSelect;

export interface CreateMaintenanceScheduleInput {
  companyId: string;
  branchId: string;
  equipmentId: string;
  maintenanceType: MaintenanceType;
  frequency: MaintenanceFrequency;
  customDays?: number | null;
  tasks: string[];
  estimatedDurationMinutes?: number | null;
  preferredDayOfWeek?: number | null;
  preferredTimeOfDay?: string | null;
  nextScheduledDate: Date;
  zone?: string | null;
  assigneeId?: string | null;
  effectiveFrom?: Date | null;
  effectiveUntil?: Date | null;
  providerType?: "INTERNAL" | "EXTERNAL" | "CERTIFIED";
  defaultProviderId?: string | null;
  workflowTemplateId?: string | null;
  actorId: string;
}

export async function createMaintenanceSchedule(
  input: CreateMaintenanceScheduleInput,
): Promise<MaintenanceScheduleRow> {
  const validation = validateMaintenanceScheduleInput({
    maintenanceType: input.maintenanceType,
    frequency: input.frequency,
    customDays: input.customDays,
    tasks: input.tasks,
    zone: input.zone,
    preferredDayOfWeek: input.preferredDayOfWeek,
    preferredTimeOfDay: input.preferredTimeOfDay,
    nextScheduledDate: input.nextScheduledDate,
    effectiveFrom: input.effectiveFrom,
    effectiveUntil: input.effectiveUntil,
    estimatedDurationMinutes: input.estimatedDurationMinutes,
  });
  if ("error" in validation) {
    throw ApiError.badRequest(validation.error);
  }

  return db.transaction(async (tx) => {
    const [equipment] = await tx
      .select({
        id: branchEquipments.id,
        companyId: branchEquipments.companyId,
        branchId: branchEquipments.branchId,
        location: branchEquipments.location,
      })
      .from(branchEquipments)
      .where(
        and(
          eq(branchEquipments.id, input.equipmentId),
          eq(branchEquipments.companyId, input.companyId),
        ),
      )
      .limit(1);

    if (!equipment) {
      throw ApiError.notFound("Equipo no encontrado para la empresa.");
    }
    if (equipment.branchId !== input.branchId) {
      throw ApiError.forbidden("El equipo pertenece a otra sucursal.");
    }

    if (input.assigneeId) {
      const [assignee] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, input.assigneeId),
            eq(users.companyId, input.companyId),
            eq(users.active, true),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);
      if (!assignee) {
        throw ApiError.badRequest("El responsable asignado no existe o no está activo en la empresa.");
      }
    }

    const [created] = await tx
      .insert(equipmentMaintenanceSchedules)
      .values({
        companyId: input.companyId,
        branchId: input.branchId,
        equipmentId: input.equipmentId,
        maintenanceType: input.maintenanceType,
        frequency: input.frequency,
        customDays: input.frequency === "CUSTOM" ? (input.customDays ?? null) : null,
        tasks: input.tasks.map((t) => t.trim()),
        estimatedDurationMinutes: input.estimatedDurationMinutes ?? null,
        preferredDayOfWeek: input.preferredDayOfWeek ?? null,
        preferredTimeOfDay: input.preferredTimeOfDay ?? null,
        nextScheduledDate: input.nextScheduledDate,
        zone: input.zone?.trim() || equipment.location || null,
        assigneeId: input.assigneeId ?? null,
        effectiveFrom: input.effectiveFrom ?? null,
        effectiveUntil: input.effectiveUntil ?? null,
        providerType: input.providerType ?? "INTERNAL",
        defaultProviderId: input.defaultProviderId ?? null,
        workflowTemplateId: input.workflowTemplateId ?? null,
        isActive: true,
        createdBy: input.actorId,
        updatedBy: input.actorId,
      })
      .returning();

    return created;
  });
}

export async function updateMaintenanceSchedule(params: {
  companyId: string;
  branchId: string;
  scheduleId: string;
  actorId: string;
  patch: Partial<{
    maintenanceType: MaintenanceType;
    frequency: MaintenanceFrequency;
    customDays: number | null;
    tasks: string[];
    estimatedDurationMinutes: number | null;
    preferredDayOfWeek: number | null;
    preferredTimeOfDay: string | null;
    nextScheduledDate: Date;
    zone: string | null;
    assigneeId: string | null;
    effectiveFrom: Date | null;
    effectiveUntil: Date | null;
    isActive: boolean;
  }>;
}): Promise<MaintenanceScheduleRow> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(equipmentMaintenanceSchedules)
      .where(
        and(
          eq(equipmentMaintenanceSchedules.id, params.scheduleId),
          eq(equipmentMaintenanceSchedules.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!existing) {
      throw ApiError.notFound("Programación de mantenimiento no encontrada.");
    }
    if (existing.branchId !== params.branchId) {
      throw ApiError.forbidden("La programación pertenece a otra sucursal.");
    }

    const nextType = params.patch.maintenanceType ?? (existing.maintenanceType as MaintenanceType);
    const nextFreq = params.patch.frequency ?? (existing.frequency as MaintenanceFrequency);
    const nextCustomDays =
      params.patch.customDays !== undefined ? params.patch.customDays : existing.customDays;
    const nextTasks = params.patch.tasks ?? ((existing.tasks as string[]) || []);
    const nextDate = params.patch.nextScheduledDate ?? existing.nextScheduledDate ?? new Date();
    const nextFrom =
      params.patch.effectiveFrom !== undefined ? params.patch.effectiveFrom : existing.effectiveFrom;
    const nextUntil =
      params.patch.effectiveUntil !== undefined
        ? params.patch.effectiveUntil
        : existing.effectiveUntil;

    const validation = validateMaintenanceScheduleInput({
      maintenanceType: nextType,
      frequency: nextFreq,
      customDays: nextCustomDays,
      tasks: nextTasks,
      zone: params.patch.zone !== undefined ? params.patch.zone : existing.zone,
      preferredDayOfWeek:
        params.patch.preferredDayOfWeek !== undefined
          ? params.patch.preferredDayOfWeek
          : existing.preferredDayOfWeek,
      preferredTimeOfDay:
        params.patch.preferredTimeOfDay !== undefined
          ? params.patch.preferredTimeOfDay
          : existing.preferredTimeOfDay,
      nextScheduledDate: nextDate,
      effectiveFrom: nextFrom,
      effectiveUntil: nextUntil,
      estimatedDurationMinutes:
        params.patch.estimatedDurationMinutes !== undefined
          ? params.patch.estimatedDurationMinutes
          : existing.estimatedDurationMinutes,
    });
    if ("error" in validation) {
      throw ApiError.badRequest(validation.error);
    }

    if (params.patch.assigneeId) {
      const [assignee] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.id, params.patch.assigneeId),
            eq(users.companyId, params.companyId),
            eq(users.active, true),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);
      if (!assignee) {
        throw ApiError.badRequest("El responsable asignado no existe o no está activo en la empresa.");
      }
    }

    const [updated] = await tx
      .update(equipmentMaintenanceSchedules)
      .set({
        maintenanceType: nextType,
        frequency: nextFreq,
        customDays: nextFreq === "CUSTOM" ? (nextCustomDays ?? null) : null,
        tasks: nextTasks.map((t) => t.trim()),
        estimatedDurationMinutes:
          params.patch.estimatedDurationMinutes !== undefined
            ? params.patch.estimatedDurationMinutes
            : existing.estimatedDurationMinutes,
        preferredDayOfWeek:
          params.patch.preferredDayOfWeek !== undefined
            ? params.patch.preferredDayOfWeek
            : existing.preferredDayOfWeek,
        preferredTimeOfDay:
          params.patch.preferredTimeOfDay !== undefined
            ? params.patch.preferredTimeOfDay
            : existing.preferredTimeOfDay,
        nextScheduledDate: nextDate,
        zone: params.patch.zone !== undefined ? params.patch.zone : existing.zone,
        assigneeId:
          params.patch.assigneeId !== undefined ? params.patch.assigneeId : existing.assigneeId,
        effectiveFrom: nextFrom,
        effectiveUntil: nextUntil,
        isActive: params.patch.isActive !== undefined ? params.patch.isActive : existing.isActive,
        updatedBy: params.actorId,
        updatedAt: new Date(),
      })
      .where(eq(equipmentMaintenanceSchedules.id, existing.id))
      .returning();

    return updated;
  });
}

export async function listMaintenanceSchedules(params: {
  companyId: string;
  branchId?: string;
  equipmentId?: string;
  activeOnly?: boolean;
}): Promise<MaintenanceScheduleRow[]> {
  const conditions = [eq(equipmentMaintenanceSchedules.companyId, params.companyId)];
  if (params.branchId) {
    conditions.push(eq(equipmentMaintenanceSchedules.branchId, params.branchId));
  }
  if (params.equipmentId) {
    conditions.push(eq(equipmentMaintenanceSchedules.equipmentId, params.equipmentId));
  }
  if (params.activeOnly) {
    conditions.push(eq(equipmentMaintenanceSchedules.isActive, true));
  }

  return db
    .select()
    .from(equipmentMaintenanceSchedules)
    .where(and(...conditions))
    .orderBy(desc(equipmentMaintenanceSchedules.createdAt));
}

export interface GenerateDueOrdersResult {
  checked: number;
  created: number;
  skippedDuplicate: number;
  deactivatedExpired: number;
  orderIds: string[];
}

/**
 * OPE-01.b — Generación durable e idempotente de órdenes de mantenimiento vencidas.
 *
 * Para cada programación vencida (`isActive && nextScheduledDate <= now`):
 * 1. Bloquea la fila de `equipment_maintenance_schedules` con `FOR UPDATE`.
 * 2. Calcula la clave determinista `occurrenceKey = scheduleId:YYYY-MM-DD`.
 * 3. Inserta la orden en `equipment_maintenance_history` con `ON CONFLICT DO NOTHING`
 *    sobre `(company_id, schedule_id, occurrence_key)`.
 * 4. Avanza `lastExecutedDate` y `nextScheduledDate` en la misma transacción
 *    (o desactiva la programación si la siguiente ocurrencia excede `effectiveUntil`).
 */
export async function generateDueMaintenanceOrders(params: {
  companyId?: string;
  branchId?: string;
  now?: Date;
}): Promise<GenerateDueOrdersResult> {
  const now = params.now ?? new Date();
  const conditions = [
    eq(equipmentMaintenanceSchedules.isActive, true),
    lte(equipmentMaintenanceSchedules.nextScheduledDate, now),
  ];
  if (params.companyId) {
    conditions.push(eq(equipmentMaintenanceSchedules.companyId, params.companyId));
  }
  if (params.branchId) {
    conditions.push(eq(equipmentMaintenanceSchedules.branchId, params.branchId));
  }

  const candidates = await db
    .select({ id: equipmentMaintenanceSchedules.id })
    .from(equipmentMaintenanceSchedules)
    .where(and(...conditions));

  let created = 0;
  let skippedDuplicate = 0;
  let deactivatedExpired = 0;
  const orderIds: string[] = [];

  for (const cand of candidates) {
    await db.transaction(async (tx) => {
      const [schedule] = await tx
        .select()
        .from(equipmentMaintenanceSchedules)
        .where(eq(equipmentMaintenanceSchedules.id, cand.id))
        .for("update");

      if (!schedule || !isScheduleDue(schedule, now)) {
        return;
      }

      const dueDate = schedule.nextScheduledDate!;
      const occurrenceKey = buildMaintenanceOccurrenceKey(schedule.id, dueDate);
      const tasks = Array.isArray(schedule.tasks) ? (schedule.tasks as string[]) : [];
      const description =
        tasks.length > 0
          ? `Mantenimiento recurrente (${schedule.frequency}): ${tasks.join("; ")}`
          : `Mantenimiento recurrente (${schedule.frequency})`;

      // Inserción idempotente protegida por índice único (company_id, schedule_id, occurrence_key).
      const inserted = await tx
        .insert(equipmentMaintenanceHistory)
        .values({
          equipmentId: schedule.equipmentId,
          companyId: schedule.companyId,
          branchId: schedule.branchId,
          scheduleId: schedule.id,
          occurrenceKey,
          assigneeId: schedule.assigneeId ?? null,
          zone: schedule.zone ?? null,
          maintenanceType: schedule.maintenanceType,
          status: "SCHEDULED",
          scheduledDate: dueDate,
          durationMinutes: schedule.estimatedDurationMinutes ?? null,
          description,
          providerType: schedule.providerType,
          createdBy: schedule.assigneeId ?? schedule.createdBy,
        })
        .onConflictDoNothing()
        .returning({ id: equipmentMaintenanceHistory.id });

      if (inserted.length > 0) {
        created++;
        orderIds.push(inserted[0].id);
      } else {
        skippedDuplicate++;
      }

      const { nextDate, deactivate } = resolveNextScheduledOccurrence({
        scheduledDate: dueDate,
        frequency: schedule.frequency as MaintenanceFrequency,
        customDays: schedule.customDays,
        effectiveUntil: schedule.effectiveUntil,
        anchorMode: "SCHEDULED_DATE",
      });

      if (deactivate) deactivatedExpired++;

      await tx
        .update(equipmentMaintenanceSchedules)
        .set({
          lastExecutedDate: dueDate,
          nextScheduledDate: nextDate,
          isActive: deactivate ? false : schedule.isActive,
          updatedAt: new Date(),
        })
        .where(eq(equipmentMaintenanceSchedules.id, schedule.id));

      await tx
        .update(branchEquipments)
        .set({
          nextMaintenanceDate: nextDate,
          updatedAt: new Date(),
        })
        .where(eq(branchEquipments.id, schedule.equipmentId));
    });
  }

  return {
    checked: candidates.length,
    created,
    skippedDuplicate,
    deactivatedExpired,
    orderIds,
  };
}

/**
 * Cierra una orden de mantenimiento y aplica la regla explícita de siguiente
 * ocurrencia sobre su programación padre (cuando `anchorMode === "COMPLETED_DATE"`
 * o cuando la programación todavía apuntaba a esta misma fecha).
 */
export async function completeScheduledMaintenanceOrder(params: {
  companyId: string;
  branchId: string;
  orderId: string;
  actorId: string;
  workPerformed: string;
  completedDate?: Date;
  durationMinutes?: number | null;
  partsCost?: number | null;
  laborCost?: number | null;
  anchorMode?: NextOccurrenceAnchor;
}): Promise<{ order: MaintenanceOrderRow; nextScheduledDate: Date | null }> {
  const completedDate = params.completedDate ?? new Date();
  const anchorMode = params.anchorMode ?? "SCHEDULED_DATE";

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(equipmentMaintenanceHistory)
      .where(
        and(
          eq(equipmentMaintenanceHistory.id, params.orderId),
          eq(equipmentMaintenanceHistory.companyId, params.companyId),
        ),
      )
      .for("update");

    if (!order) {
      throw ApiError.notFound("Orden de mantenimiento no encontrada.");
    }
    if (order.branchId !== params.branchId) {
      throw ApiError.forbidden("La orden pertenece a otra sucursal.");
    }

    const totalCost =
      params.partsCost !== undefined || params.laborCost !== undefined
        ? (params.partsCost ?? 0) + (params.laborCost ?? 0)
        : order.totalCost;

    let nextScheduledDate: Date | null = null;
    if (order.scheduleId) {
      const [schedule] = await tx
        .select()
        .from(equipmentMaintenanceSchedules)
        .where(eq(equipmentMaintenanceSchedules.id, order.scheduleId))
        .for("update");

      if (schedule) {
        const resolved = resolveNextScheduledOccurrence({
          scheduledDate: order.scheduledDate,
          completedDate,
          frequency: schedule.frequency as MaintenanceFrequency,
          customDays: schedule.customDays,
          effectiveUntil: schedule.effectiveUntil,
          anchorMode,
        });
        nextScheduledDate = resolved.nextDate;

        await tx
          .update(equipmentMaintenanceSchedules)
          .set({
            lastExecutedDate: completedDate,
            nextScheduledDate: resolved.nextDate,
            isActive: resolved.deactivate ? false : schedule.isActive,
            updatedBy: params.actorId,
            updatedAt: new Date(),
          })
          .where(eq(equipmentMaintenanceSchedules.id, schedule.id));
      }
    }

    const [updatedOrder] = await tx
      .update(equipmentMaintenanceHistory)
      .set({
        status: "COMPLETED",
        completedDate,
        workPerformed: params.workPerformed,
        durationMinutes: params.durationMinutes ?? order.durationMinutes,
        partsCost: params.partsCost ?? order.partsCost,
        laborCost: params.laborCost ?? order.laborCost,
        totalCost,
        nextMaintenanceDate: nextScheduledDate,
        updatedBy: params.actorId,
        updatedAt: new Date(),
      })
      .where(eq(equipmentMaintenanceHistory.id, order.id))
      .returning();

    await tx
      .update(branchEquipments)
      .set({
        lastMaintenanceDate: completedDate,
        nextMaintenanceDate: nextScheduledDate,
        updatedBy: params.actorId,
        updatedAt: new Date(),
      })
      .where(eq(branchEquipments.id, order.equipmentId));

    return { order: updatedOrder, nextScheduledDate };
  });
}

/** Exposición de helper para pruebas/operación con SQL crudo. */
export const _sqlRef = sql;
