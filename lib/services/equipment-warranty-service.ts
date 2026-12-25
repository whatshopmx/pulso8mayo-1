import { and, eq, inArray } from "drizzle-orm";
import { v4 as uuidv4, v5 as uuidv5 } from "uuid";
import { db } from "@/lib/db";
import { equipmentAlerts, equipmentWarranties } from "@/lib/db/schema/equipment";
import { warrantyInputSchema, warrantyTiming } from "@/lib/equipment/warranty";
import { ApiError } from "@/lib/api/error";
import { assertEquipmentOperable, lockMaintenanceEquipment } from "./equipment-maintenance-lifecycle";
import type { CreateWarrantyInput } from "./equipment-service";

export async function createEquipmentWarranty(data: CreateWarrantyInput, actorId: string, requestKey?: string) {
  if (Number.isNaN(data.startDate.getTime()) || Number.isNaN(data.endDate.getTime())) throw ApiError.badRequest("Fecha de garantía inválida.");
  const parsed = warrantyInputSchema.parse({ ...data, startDate: data.startDate.toISOString(), endDate: data.endDate.toISOString() });
  const values = { ...parsed, startDate: new Date(parsed.startDate), endDate: new Date(parsed.endDate) };
  const id = requestKey ? uuidv5(`equipment-warranty:${data.companyId}:${data.equipmentId}:${requestKey}`, uuidv5.URL) : uuidv4();
  return db.transaction(async tx => {
    const asset = await lockMaintenanceEquipment(tx, data.equipmentId, data.companyId);
    const [existing] = await tx.select().from(equipmentWarranties).where(and(eq(equipmentWarranties.id, id), eq(equipmentWarranties.companyId, data.companyId), eq(equipmentWarranties.equipmentId, asset.id)));
    if (existing) {
      for (const key of Object.keys(warrantyInputSchema.shape)) {
        const value = values[key] ?? null;
        const stored = existing[key] ?? null;
        if (value instanceof Date ? !(stored instanceof Date) || stored.getTime() !== value.getTime() : stored !== value) throw ApiError.conflict("La solicitud de garantía ya se registró con datos distintos. Recarga el expediente.");
      }
      return existing;
    }
    assertEquipmentOperable(asset.status);
    const [warranty] = await tx.insert(equipmentWarranties).values({ ...values, id, equipmentId: asset.id, companyId: asset.companyId,
      status: warrantyTiming(values.startDate, values.endDate, values.alertDaysBefore).expired ? "EXPIRED" : "ACTIVE", createdBy: actorId,
    }).returning();
    return warranty;
  });
}

export const warrantyExpirationAlertId = (id: string) => uuidv5(`equipment-warranty-expiration:${id}`, uuidv5.URL);

/** Stable alert PK plus row locks make retries durable without a new schema. */
export async function generateWarrantyExpirationAlerts(input: { companyId?: string; now?: Date } = {}) {
  const now = input.now ?? new Date();
  const candidates = await db.select({ id: equipmentWarranties.id, equipmentId: equipmentWarranties.equipmentId, companyId: equipmentWarranties.companyId })
    .from(equipmentWarranties).where(and(eq(equipmentWarranties.status, "ACTIVE"), input.companyId ? eq(equipmentWarranties.companyId, input.companyId) : undefined));
  let created = 0;
  for (const candidate of candidates) {
    await db.transaction(async tx => {
      const asset = await lockMaintenanceEquipment(tx, candidate.equipmentId, candidate.companyId);
      if (asset.status === "DISPOSED") return;
      const [warranty] = await tx.select().from(equipmentWarranties).where(and(eq(equipmentWarranties.id, candidate.id), eq(equipmentWarranties.companyId, asset.companyId), eq(equipmentWarranties.equipmentId, asset.id))).for("update");
      if (!warranty || warranty.status !== "ACTIVE") return;
      const timing = warrantyTiming(warranty.startDate, warranty.endDate, warranty.alertDaysBefore ?? 30, now);
      if (!timing.due) return;
      const title = timing.expired ? "Garantía vencida" : timing.daysRemaining === 0 ? "La garantía vence hoy" : "Garantía por vencer";
      const description = `${warranty.provider} · ${warranty.warrantyNumber || "Sin número"} · Vencimiento ${warranty.endDate.toISOString().slice(0, 10)}`;
      const inserted = await tx.insert(equipmentAlerts).values({ id: warrantyExpirationAlertId(warranty.id), companyId: asset.companyId,
        branchId: asset.branchId, equipmentId: asset.id, alertType: "WARRANTY_EXPIRING", severity: "HIGH",
        title, description,
        dueDate: warranty.endDate,
      }).onConflictDoNothing().returning({ id: equipmentAlerts.id });
      if (!inserted.length) await tx.update(equipmentAlerts).set({ title, description, dueDate: warranty.endDate, updatedAt: now }).where(and(
        eq(equipmentAlerts.id, warrantyExpirationAlertId(warranty.id)), eq(equipmentAlerts.companyId, asset.companyId), inArray(equipmentAlerts.status, ["ACTIVE", "ACKNOWLEDGED"]),
      ));
      await tx.update(equipmentWarranties).set({ alertSent: true, status: timing.expired ? "EXPIRED" : "ACTIVE", updatedAt: now })
        .where(and(eq(equipmentWarranties.id, warranty.id), eq(equipmentWarranties.companyId, asset.companyId)));
      created += inserted.length;
    });
  }
  return { checked: candidates.length, created };
}
