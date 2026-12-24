import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branchEquipments, branchComplianceServices, equipmentAlerts } from "@/lib/db/schema/equipment";
import type { BranchScope } from "@/lib/branch-scope";
import { assertScopeCoversBranch } from "@/lib/equipment/scope";
import { ApiError } from "@/lib/api/error";

export async function listEquipmentAlerts(companyId: string, scope: BranchScope) {
  if (scope.kind === "NONE") return [];
  const rows = await db.select({ alert: equipmentAlerts,
    equipment: { name: branchEquipments.name, equipmentCode: branchEquipments.equipmentCode },
    service: { serviceName: branchComplianceServices.serviceName },
  }).from(equipmentAlerts).leftJoin(branchEquipments, and(
    eq(branchEquipments.id, equipmentAlerts.equipmentId), eq(branchEquipments.companyId, equipmentAlerts.companyId), eq(branchEquipments.branchId, equipmentAlerts.branchId),
  )).leftJoin(branchComplianceServices, and(
    eq(branchComplianceServices.id, equipmentAlerts.serviceConfigId), eq(branchComplianceServices.companyId, equipmentAlerts.companyId), eq(branchComplianceServices.branchId, equipmentAlerts.branchId),
  )).where(and(eq(equipmentAlerts.companyId, companyId), inArray(equipmentAlerts.status, ["ACTIVE", "ACKNOWLEDGED"]),
    scope.kind === "BRANCH" ? eq(equipmentAlerts.branchId, scope.branchId) : undefined,
  )).orderBy(sql`case ${equipmentAlerts.severity} when 'CRITICAL' then 0 when 'HIGH' then 1 when 'MEDIUM' then 2 else 3 end`, asc(equipmentAlerts.dueDate), asc(equipmentAlerts.id));
  return rows.map(row => ({ ...row.alert, equipment: row.equipment, service: row.service }));
}

export async function changeEquipmentAlert(input: {
  id: string; companyId: string; scope: BranchScope; actorId: string; action: "ACKNOWLEDGE" | "RESOLVE"; notes?: string;
}) {
  return db.transaction(async tx => {
    const [row] = await tx.select().from(equipmentAlerts).where(and(eq(equipmentAlerts.id, input.id), eq(equipmentAlerts.companyId, input.companyId))).for("update");
    if (!row) throw ApiError.notFound("Alerta no encontrada.");
    assertScopeCoversBranch(input.scope, row.branchId);
    if (input.action === "ACKNOWLEDGE" && row.status === "ACKNOWLEDGED") return row;
    const notes = input.notes?.trim();
    if (input.action === "RESOLVE" && !notes) throw ApiError.badRequest("Describe cómo se resolvió la alerta.");
    if (input.action === "RESOLVE" && row.status === "RESOLVED" && row.resolutionNotes === notes) return row;
    if (!['ACTIVE', 'ACKNOWLEDGED'].includes(row.status ?? '')) throw ApiError.conflict("La alerta ya no admite esta acción.");
    const now = new Date();
    const [updated] = await tx.update(equipmentAlerts).set(input.action === "ACKNOWLEDGE" ? {
      status: "ACKNOWLEDGED", acknowledgedBy: input.actorId, acknowledgedAt: now, updatedAt: now,
    } : { status: "RESOLVED", resolvedBy: input.actorId, resolvedAt: now, resolutionNotes: notes, updatedAt: now })
      .where(and(eq(equipmentAlerts.id, row.id), eq(equipmentAlerts.companyId, input.companyId))).returning();
    return updated;
  });
}
