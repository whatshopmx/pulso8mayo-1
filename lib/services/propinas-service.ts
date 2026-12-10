// Post-Fase 10 / T21: Propinas Service
// Computes and records auditable tip pool distribution proportional to hours worked.

import { db } from "@/lib/db";
import { propinas, propinaAsignaciones, users, branches, shiftSessions } from "@/lib/db/schema";
import { eq, and, desc, gte, inArray, lte, isNull } from "drizzle-orm";
import { distributeWeightedCents } from "./propinas-distribution";

export interface CalculatePropinasInput {
  companyId: string;
  branchId: string;
  businessDate: string;
  shift: "MATUTINO" | "VESPERTINO" | "COMPLETO";
  totalPoolCents: number;
  registeredBy: string;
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

  // Compute actual hours worked from shiftSessions for the businessDate (Mexico City day window)
  const dayStart = new Date(`${input.businessDate}T00:00:00-06:00`);
  const dayEnd = new Date(`${input.businessDate}T23:59:59.999-06:00`);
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
        gte(shiftSessions.startedAt, dayStart),
        lte(shiftSessions.startedAt, dayEnd)
      )
    );

  const operationalIds = new Set(operationalStaff.map((u) => u.id));
  const hoursByUser = new Map<string, number>();

  for (const s of sessions) {
    if (!operationalIds.has(s.userId)) continue;
    const endMs = s.endedAt ? s.endedAt.getTime() : Date.now();
    const grossMinutes = Math.max(0, (endMs - s.startedAt.getTime()) / 60000);
    const netMinutes = Math.max(0, grossMinutes - Number(s.totalBreakMinutes || 0));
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
