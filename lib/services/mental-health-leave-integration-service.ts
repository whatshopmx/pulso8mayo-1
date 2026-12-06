import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { leaveRequests, leaveTypes, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { MentalHealthLeaveService } from "@/lib/services/mental-health-leave-service";
import { getReformStatus } from "@/lib/company/labor-reform-status-catalog";

export const MENTAL_HEALTH_LEAVE_TYPE_NAME = "Licencia de Salud Mental (Política)";
export const MENTAL_HEALTH_MAX_ANNUAL_DAYS = 7;
export const PRIVACY_SHIELDED_REASON =
  "Permiso de salud mental — diagnóstico protegido (sin obligación de revelar detalle médico).";

export function isMentalHealthLeaveType(name: string): boolean {
  const normalized = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  return /SALUD\s*MENTAL|MENTAL\s*HEALTH/.test(normalized);
}

export async function getMentalHealthLeaveBalance(
  companyId: string,
  userId: string,
  year: number,
) {
  const reform = getReformStatus("LICENCIAS_SALUD_MENTAL");
  const startOfYear = new Date(`${year}-01-01T00:00:00Z`);
  const endOfYear = new Date(`${year}-12-31T23:59:59Z`);

  const rows = await db
    .select({
      id: leaveRequests.id,
      totalDays: leaveRequests.totalDays,
      status: leaveRequests.status,
      startDate: leaveRequests.startDate,
      endDate: leaveRequests.endDate,
      typeName: leaveTypes.name,
    })
    .from(leaveRequests)
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(
      and(
        eq(leaveRequests.companyId, companyId),
        eq(leaveRequests.userId, userId),
        inArray(leaveRequests.status, ["APPROVED", "PENDING", "COMPLETED"] as const),
        gte(leaveRequests.startDate, startOfYear),
        lte(leaveRequests.startDate, endOfYear),
      ),
    );

  const mentalRows = rows.filter((r) => isMentalHealthLeaveType(r.typeName));
  const usedDays = mentalRows.reduce((acc, r) => acc + Number(r.totalDays || 0), 0);

  return {
    year,
    maxAnnualDays: MENTAL_HEALTH_MAX_ANNUAL_DAYS,
    usedDays,
    remainingDays: Math.max(0, MENTAL_HEALTH_MAX_ANNUAL_DAYS - usedDays),
    legalStatus: reform?.status ?? "PENDING_INITIATIVE",
    legalBasisNote: reform?.basis ?? "Iniciativa legislativa pendiente; opera como política interna.",
    requests: mentalRows.map((r) => ({
      id: r.id,
      startDate: r.startDate,
      endDate: r.endDate,
      totalDays: r.totalDays,
      status: r.status,
      privacyShielded: true,
    })),
  };
}

export async function submitMentalHealthLeaveRequest(
  companyId: string,
  actorId: string,
  input: {
    userId: string;
    startDate: string; // YYYY-MM-DD
    daysRequested: number;
    hasMedicalCertificate: boolean;
  },
) {
  const year = Number(input.startDate.slice(0, 4));
  const startDt = new Date(`${input.startDate}T00:00:00Z`);
  if (Number.isNaN(startDt.getTime())) {
    throw ApiError.badRequest("startDate debe tener formato YYYY-MM-DD.");
  }

  return db.transaction(async (tx) => {
    // Bloqueo transaccional por empleado/año para evitar que dos solicitudes
    // concurrentes rebasen el tope anual de 7 días.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`mhl:${companyId}:${input.userId}:${year}`}))`,
    );

    const [employee] = await tx
      .select({ id: users.id, branchId: users.branchId })
      .from(users)
      .where(and(eq(users.id, input.userId), eq(users.companyId, companyId)))
      .limit(1);
    if (!employee) {
      throw ApiError.notFound("Colaborador no encontrado en esta empresa.");
    }

    const companyTypes = await tx
      .select({ id: leaveTypes.id, name: leaveTypes.name })
      .from(leaveTypes)
      .where(eq(leaveTypes.companyId, companyId));
    let mentalTypeId = companyTypes.find((t) => isMentalHealthLeaveType(t.name))?.id;

    if (!mentalTypeId) {
      const [createdType] = await tx
        .insert(leaveTypes)
        .values({
          companyId,
          name: MENTAL_HEALTH_LEAVE_TYPE_NAME,
          isPaid: true,
          isActive: true,
        })
        .returning({ id: leaveTypes.id });
      mentalTypeId = createdType.id;
    }

    const startOfYear = new Date(`${year}-01-01T00:00:00Z`);
    const endOfYear = new Date(`${year}-12-31T23:59:59Z`);
    const existing = await tx
      .select({ totalDays: leaveRequests.totalDays })
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.companyId, companyId),
          eq(leaveRequests.userId, input.userId),
          eq(leaveRequests.leaveTypeId, mentalTypeId),
          inArray(leaveRequests.status, ["APPROVED", "PENDING", "COMPLETED"] as const),
          gte(leaveRequests.startDate, startOfYear),
          lte(leaveRequests.startDate, endOfYear),
        ),
      );

    const priorDaysUsedThisYear = existing.reduce((acc, r) => acc + Number(r.totalDays || 0), 0);

    const validation = MentalHealthLeaveService.requestMentalHealthLeave({
      userId: input.userId,
      companyId,
      daysRequested: input.daysRequested,
      startDate: startDt,
      hasMedicalCertificate: input.hasMedicalCertificate,
      priorDaysUsedThisYear,
    });

    if (!validation.success || !validation.request) {
      throw ApiError.conflict(validation.message);
    }

    const endDt = new Date(`${validation.request.endDate}T00:00:00Z`);
    const [inserted] = await tx
      .insert(leaveRequests)
      .values({
        companyId,
        userId: input.userId,
        branchId: employee.branchId ?? null,
        leaveTypeId: mentalTypeId,
        startDate: startDt,
        endDate: endDt,
        totalDays: input.daysRequested,
        reason: PRIVACY_SHIELDED_REASON,
        status: "PENDING",
        createdBy: actorId,
      })
      .returning();

    return {
      request: inserted,
      privacyShielded: true,
      legalStatus: validation.legalStatus,
      legalBasisNote: validation.legalBasisNote,
      remainingDaysAfterRequest:
        MENTAL_HEALTH_MAX_ANNUAL_DAYS - (priorDaysUsedThisYear + input.daysRequested),
    };
  });
}
