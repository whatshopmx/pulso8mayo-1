// Post-Fase 10 / T21: Propinas Service
// Computes and records auditable tip pool distribution proportional to hours worked.

import { db } from "@/lib/db";
import { propinas, propinaAsignaciones, users, branches, shiftSessions } from "@/lib/db/schema";
import { eq, and, desc, gte, inArray, lte, isNull, or } from "drizzle-orm";
import { distributeWeightedCents } from "./propinas-distribution";
import { BUSINESS_TIMEZONE } from "@/lib/business-date";

export type PropinaShift = "MATUTINO" | "VESPERTINO" | "COMPLETO";

export interface CalculatePropinasInput {
  companyId: string;
  branchId: string;
  businessDate: string;
  shift: PropinaShift;
  totalPoolCents: number;
  registeredBy: string;
  timeZone?: string;
}

function getZoneOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);

  const read = (type: string): number =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);

  const asIfUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour") % 24,
    read("minute"),
    read("second"),
  );
  return asIfUtc - at.getTime();
}

function localTimeToUtc(
  businessDate: string,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date {
  const [y, m, d] = businessDate.split("-").map(Number);
  const utcGuess = Date.UTC(y, m - 1, d, hour, minute, second, 0);
  const offset = getZoneOffsetMs(new Date(utcGuess), timeZone);
  return new Date(utcGuess - offset);
}

/**
 * Resuelve la ventana horaria UTC exacta para el turno de propinas en la zona horaria indicada:
 * - MATUTINO:   00:00:00.000 - 15:59:59.999
 * - VESPERTINO: 16:00:00.000 - 23:59:59.999
 * - COMPLETO:   00:00:00.000 - 23:59:59.999
 */
export function resolvePropinaShiftWindow(
  businessDate: string,
  shift: PropinaShift,
  timeZone: string = BUSINESS_TIMEZONE,
): { windowStart: Date; windowEnd: Date } {
  const dayStart = localTimeToUtc(businessDate, 0, 0, 0, timeZone);
  const splitAt16 = localTimeToUtc(businessDate, 16, 0, 0, timeZone);
  const nextDayStart = localTimeToUtc(businessDate, 24, 0, 0, timeZone);

  if (shift === "MATUTINO") {
    return {
      windowStart: dayStart,
      windowEnd: new Date(splitAt16.getTime() - 1),
    };
  }
  if (shift === "VESPERTINO") {
    return {
      windowStart: splitAt16,
      windowEnd: new Date(nextDayStart.getTime() - 1),
    };
  }
  return {
    windowStart: dayStart,
    windowEnd: new Date(nextDayStart.getTime() - 1),
  };
}

export async function calculatePropinasDistribution(input: CalculatePropinasInput) {
  // Check duplicate
  const existing = await db
    .select()
    .from(propinas)
    .where(
      and(
        eq(propinas.companyId, input.companyId),
        eq(propinas.branchId, input.branchId),
        eq(propinas.businessDate, input.businessDate),
        eq(propinas.shift, input.shift)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    throw new Error(
      `Ya existe una distribución de propinas registrada para el turno ${input.shift} del ${input.businessDate}.`
    );
  }

  // Fetch operational staff in branch (EMPLEADO — LFT Art. 346: tips belong to floor staff, not corporate admins)
  const staff = await db
    .select({
      id: users.id,
      name: users.name,
      role: users.role,
    })
    .from(users)
    .where(
      and(
        eq(users.companyId, input.companyId),
        eq(users.branchId, input.branchId),
        isNull(users.deletedAt)
      )
    );

  const operationalStaff = staff.filter((u) => u.role === "EMPLEADO" || !u.role);

  if (operationalStaff.length === 0) {
    throw new Error("No hay empleados operativos (EMPLEADO) registrados en esta sucursal para distribuir propinas.");
  }

  // Compute actual hours worked from shiftSessions overlapping the selected shift window
  const { windowStart, windowEnd } = resolvePropinaShiftWindow(
    input.businessDate,
    input.shift,
    input.timeZone || BUSINESS_TIMEZONE,
  );
  const sessions = await db
    .select({
      userId: shiftSessions.userId,
      startedAt: shiftSessions.startedAt,
      endedAt: shiftSessions.endedAt,
      totalBreakMinutes: shiftSessions.totalBreakMinutes,
    })
    .from(shiftSessions)
    .where(
      and(
        inArray(shiftSessions.branchId, db.select({ id: branches.id }).from(branches).where(eq(branches.companyId, input.companyId))),
        eq(shiftSessions.branchId, input.branchId),
        lte(shiftSessions.startedAt, windowEnd),
        or(isNull(shiftSessions.endedAt), gte(shiftSessions.endedAt, windowStart))
      )
    );

  const operationalIds = new Set(operationalStaff.map((u) => u.id));
  const hoursByUser = new Map<string, number>();
  const windowStartMs = windowStart.getTime();
  const windowEndMs = windowEnd.getTime();
  const nowMs = Date.now();

  for (const s of sessions) {
    if (!operationalIds.has(s.userId)) continue;
    const rawStartMs = s.startedAt.getTime();
    const rawEndMs = s.endedAt ? s.endedAt.getTime() : Math.min(nowMs, windowEndMs);
    const clampedStartMs = Math.max(rawStartMs, windowStartMs);
    const clampedEndMs = Math.min(rawEndMs, windowEndMs);
    if (clampedEndMs <= clampedStartMs) continue;

    const totalRawMs = Math.max(1, rawEndMs - rawStartMs);
    const overlapRatio = (clampedEndMs - clampedStartMs) / totalRawMs;
    const grossMinutes = (clampedEndMs - clampedStartMs) / 60000;
    const proratedBreakMinutes = Number(s.totalBreakMinutes || 0) * overlapRatio;
    const netMinutes = Math.max(0, grossMinutes - proratedBreakMinutes);
    const hours = Math.round((netMinutes / 60) * 100) / 100;
    if (hours > 0) {
      hoursByUser.set(s.userId, (hoursByUser.get(s.userId) ?? 0) + hours);
    }
  }

  // Prefer employees who actually clocked in that day; fallback to all operational staff at 8h if no sessions exist
  const weightedStaff =
    hoursByUser.size > 0
      ? Array.from(hoursByUser.entries()).map(([userId, hoursWorked]) => ({
          userId,
          hoursWorked,
        }))
      : operationalStaff.map((u) => ({ userId: u.id, hoursWorked: 8 }));

  const reparto = distributeWeightedCents(input.totalPoolCents, weightedStaff);
  const perStaffAmountCents = reparto.perStaffAmountCents;
  const totalDistributedCents = reparto.totalDistributedCents;

  const [propinaHeader] = await db
    .insert(propinas)
    .values({
      companyId: input.companyId,
      branchId: input.branchId,
      businessDate: input.businessDate,
      shift: input.shift,
      totalPoolCents: input.totalPoolCents,
      distributedCents: totalDistributedCents,
      status: "CALCULATED",
      registeredBy: input.registeredBy,
    })
    .returning();

  const assignmentsToInsert = reparto.asignaciones.map((asig) => ({
    propinaId: propinaHeader.id,
    userId: asig.userId,
    hoursWorked: String(asig.hoursWorked),
    points: "1.0",
    assignedAmountCents: asig.assignedAmountCents,
  }));

  await db.insert(propinaAsignaciones).values(assignmentsToInsert);

  return {
    header: propinaHeader,
    staffCount: reparto.asignaciones.length,
    perStaffAmountCents,
    totalDistributedCents,
  };
}

export async function getPropinasHistory(companyId: string, branchId?: string) {
  const conditions = [eq(propinas.companyId, companyId)];
  if (branchId) {
    conditions.push(eq(propinas.branchId, branchId));
  }

  const rows = await db
    .select({
      id: propinas.id,
      branchId: propinas.branchId,
      branchName: branches.name,
      businessDate: propinas.businessDate,
      shift: propinas.shift,
      totalPoolCents: propinas.totalPoolCents,
      distributedCents: propinas.distributedCents,
      status: propinas.status,
      registeredByName: users.name,
      createdAt: propinas.createdAt,
    })
    .from(propinas)
    .innerJoin(branches, eq(propinas.branchId, branches.id))
    .leftJoin(users, eq(propinas.registeredBy, users.id))
    .where(and(...conditions))
    .orderBy(desc(propinas.businessDate), desc(propinas.createdAt));

  return rows;
}

export interface PropinaDetailAssignment {
  id: string;
  userId: string;
  userName: string;
  hoursWorked: number;
  points: number;
  assignedAmountCents: number;
}

export interface PropinaDetail {
  id: string;
  branchId: string;
  branchName: string;
  businessDate: string;
  shift: string;
  totalPoolCents: number;
  distributedCents: number;
  status: "CALCULATED" | "DISBURSED";
  registeredByName: string | null;
  createdAt: Date;
  assignments: PropinaDetailAssignment[];
}

export async function getPropinaDetail(
  companyId: string,
  propinaId: string,
): Promise<PropinaDetail | null> {
  const [header] = await db
    .select({
      id: propinas.id,
      branchId: propinas.branchId,
      branchName: branches.name,
      businessDate: propinas.businessDate,
      shift: propinas.shift,
      totalPoolCents: propinas.totalPoolCents,
      distributedCents: propinas.distributedCents,
      status: propinas.status,
      registeredByName: users.name,
      createdAt: propinas.createdAt,
    })
    .from(propinas)
    .innerJoin(branches, eq(propinas.branchId, branches.id))
    .leftJoin(users, eq(propinas.registeredBy, users.id))
    .where(and(eq(propinas.id, propinaId), eq(propinas.companyId, companyId)))
    .limit(1);

  if (!header) return null;

  const assignmentRows = await db
    .select({
      id: propinaAsignaciones.id,
      userId: propinaAsignaciones.userId,
      userName: users.name,
      hoursWorked: propinaAsignaciones.hoursWorked,
      points: propinaAsignaciones.points,
      assignedAmountCents: propinaAsignaciones.assignedAmountCents,
    })
    .from(propinaAsignaciones)
    .leftJoin(users, eq(propinaAsignaciones.userId, users.id))
    .where(eq(propinaAsignaciones.propinaId, propinaId));

  return {
    ...header,
    status: header.status as "CALCULATED" | "DISBURSED",
    assignments: assignmentRows.map((a) => ({
      id: a.id,
      userId: a.userId,
      userName: a.userName || "Empleado",
      hoursWorked: Number(a.hoursWorked || 0),
      points: Number(a.points || 1),
      assignedAmountCents: Number(a.assignedAmountCents || 0),
    })),
  };
}

export async function markPropinaDisbursed(
  companyId: string,
  propinaId: string,
): Promise<{ id: string; status: "DISBURSED"; branchId: string } | null> {
  const [updated] = await db
    .update(propinas)
    .set({ status: "DISBURSED" })
    .where(and(eq(propinas.id, propinaId), eq(propinas.companyId, companyId)))
    .returning({
      id: propinas.id,
      status: propinas.status,
      branchId: propinas.branchId,
    });

  if (!updated) return null;
  return {
    id: updated.id,
    status: "DISBURSED",
    branchId: updated.branchId,
  };
}
