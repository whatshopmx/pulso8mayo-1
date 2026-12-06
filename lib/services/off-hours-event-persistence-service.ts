import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { configChangeLogs, offHoursEvents, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { OffHoursEventService } from "@/lib/services/off-hours-event-service";

function addDaysCivil(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export async function listOffHoursEvents(
  companyId: string,
  filters?: { branchId?: string | null; userId?: string | null },
) {
  const conditions = [eq(offHoursEvents.companyId, companyId)];
  if (filters?.branchId) conditions.push(eq(offHoursEvents.branchId, filters.branchId));
  if (filters?.userId) conditions.push(eq(offHoursEvents.userId, filters.userId));

  const rows = await db
    .select()
    .from(offHoursEvents)
    .where(and(...conditions))
    .orderBy(desc(offHoursEvents.createdAt));

  const today = new Date().toISOString().slice(0, 10);
  return rows.map((row) => ({
    ...row,
    isExpired:
      row.compensatoryRestStatus === "PENDING_SELECTION" && today > row.selectionDeadline,
  }));
}

export async function createOffHoursEvent(
  companyId: string,
  actorId: string,
  input: {
    branchId: string;
    userId: string;
    eventTitle: string;
    eventDate: string; // YYYY-MM-DD
    hoursSpent: number;
    isRestDayEvent: boolean;
    justificationByEmployer: string;
  },
) {
  const [employee] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, input.userId), eq(users.companyId, companyId)))
    .limit(1);

  if (!employee) {
    throw ApiError.notFound("Colaborador no encontrado en esta empresa.");
  }

  const scheduled = OffHoursEventService.scheduleOffHoursEvent({
    companyId,
    branchId: input.branchId,
    userId: input.userId,
    eventTitle: input.eventTitle.trim(),
    eventDate: new Date(`${input.eventDate}T12:00:00Z`),
    hoursSpent: input.hoursSpent,
    isRestDayEvent: input.isRestDayEvent,
    justificationByEmployer: input.justificationByEmployer.trim(),
  });

  const selectionDeadline = addDaysCivil(input.eventDate, 30);

  const [saved] = await db
    .insert(offHoursEvents)
    .values({
      companyId,
      branchId: input.branchId,
      userId: input.userId,
      eventTitle: input.eventTitle.trim(),
      eventDate: input.eventDate,
      hoursSpent: input.hoursSpent,
      isRestDayEvent: input.isRestDayEvent,
      extraSurchargeRate: String(scheduled.event.extraSurchargeRate),
      justificationByEmployer: input.justificationByEmployer.trim(),
      compensatoryRestStatus: scheduled.event.compensatoryRestStatus,
      selectionDeadline,
      legalStatus: "POLICY",
      legalBasisNote: scheduled.legalBasisNote,
      createdBy: actorId,
    })
    .returning();

  await db.insert(configChangeLogs).values({
    companyId,
    userId: actorId,
    fieldName: `off_hours_event:${saved.id}`,
    oldValue: null,
    newValue: {
      eventTitle: saved.eventTitle,
      eventDate: saved.eventDate,
      isRestDayEvent: saved.isRestDayEvent,
      legalStatus: "POLICY",
    },
  });

  return saved;
}

export async function selectOffHoursCompensatoryRest(
  companyId: string,
  actorId: string,
  input: { eventId: string; chosenDate: string },
) {
  const [existing] = await db
    .select()
    .from(offHoursEvents)
    .where(and(eq(offHoursEvents.id, input.eventId), eq(offHoursEvents.companyId, companyId)))
    .limit(1);

  if (!existing) {
    throw ApiError.notFound("Evento fuera de jornada no encontrado en esta empresa.");
  }

  if (input.chosenDate < existing.eventDate) {
    throw ApiError.badRequest(
      "La fecha de descanso compensatorio no puede ser anterior a la fecha del evento.",
    );
  }

  const check = OffHoursEventService.selectCompensatoryRestDate(
    existing.id,
    new Date(`${input.chosenDate}T12:00:00Z`),
    new Date(`${existing.eventDate}T12:00:00Z`),
  );
  if (!check.success) {
    throw ApiError.badRequest(check.message);
  }

  const [updated] = await db
    .update(offHoursEvents)
    .set({
      compensatoryRestChosenDate: input.chosenDate,
      compensatoryRestStatus: "SCHEDULED",
      selectedBy: actorId,
      updatedAt: new Date(),
    })
    .where(and(eq(offHoursEvents.id, existing.id), eq(offHoursEvents.companyId, companyId)))
    .returning();

  await db.insert(configChangeLogs).values({
    companyId,
    userId: actorId,
    fieldName: `off_hours_event_rest:${existing.id}`,
    oldValue: {
      compensatoryRestChosenDate: existing.compensatoryRestChosenDate,
      compensatoryRestStatus: existing.compensatoryRestStatus,
    },
    newValue: {
      compensatoryRestChosenDate: updated.compensatoryRestChosenDate,
      compensatoryRestStatus: updated.compensatoryRestStatus,
    },
  });

  return updated;
}
