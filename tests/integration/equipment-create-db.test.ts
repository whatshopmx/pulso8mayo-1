import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableColumns, getTableName, SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { branchEquipments, branchComplianceServices, equipmentCatalog, equipmentMaintenanceHistory, equipmentMaintenanceSchedules, equipmentAlerts, equipmentWarranties, serviceProviders } from "@/lib/db/schema/equipment";

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof drizzle> }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: "ADMIN", branchId: null } }),
  requireTenant: async () => ({ id: "11111111-1111-4111-8111-111111111111", branchId: null }),
}));
import { equipmentService } from "@/lib/services/equipment-service";
import { POST as createMaintenance } from "@/app/api/equipment/maintenance/route";
import { PUT as closeMaintenance } from "@/app/api/equipment/[id]/maintenance/route";
import { POST as registerWarranty } from "@/app/api/equipment/[id]/warranty/route";
import { GET as getAlerts } from "@/app/api/equipment/alerts/route";
import { GET as getCalendar } from "@/app/api/equipment/maintenance/upcoming/route";
import { PATCH as patchAlert } from "@/app/api/equipment/alerts/[id]/route";
import { listEquipmentAlerts, changeEquipmentAlert } from "@/lib/services/equipment-alert-service";
import { generateWarrantyExpirationAlerts, warrantyExpirationAlertId } from "@/lib/services/equipment-warranty-service";
import { completeScheduledMaintenanceOrder, generateDueMaintenanceOrders, createMaintenanceSchedule, updateMaintenanceSchedule } from "@/lib/services/maintenance-schedule-service";
import { eq } from "drizzle-orm";

const pg = new PGlite();
const companyId = "11111111-1111-4111-8111-111111111111";
const branchId = "22222222-2222-4222-8222-222222222222";
const input = { companyId, branchId, name: "Horno", equipmentCode: "HOR-1", type: "OVEN",
  nextMaintenanceDate: new Date("2027-01-15T00:00:00Z") };

// Production column names/types/defaults; external tenant/user FKs and enums are
// intentionally not reproduced here. The test exercises real SQL/transactions.
beforeAll(async () => {
  state.db = drizzle(pg);
  const dialect = new PgDialect();
  for (const table of [equipmentCatalog, branchEquipments, equipmentMaintenanceHistory, equipmentMaintenanceSchedules, equipmentAlerts, equipmentWarranties, branchComplianceServices, serviceProviders]) {
    const definitions = Object.values(getTableColumns(table)).map(column => {
      const type = column.columnType === "PgEnumColumn" ? "text" : column.getSQLType();
      const value = column.default;
      const fallback = value === undefined ? "" : value instanceof SQL ? dialect.sqlToQuery(value).sql
        : typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value);
      return `"${column.name}" ${type}${column.primary ? " PRIMARY KEY" : ""}${column.notNull ? " NOT NULL" : ""}${fallback ? ` DEFAULT ${fallback}` : ""}`;
    });
    await pg.exec(`CREATE TABLE "${getTableName(table)}" (${definitions.join(",")})`);
  }
  await pg.exec(`ALTER TABLE branch_equipments ADD FOREIGN KEY (catalog_id) REFERENCES equipment_catalog(id);
    ALTER TABLE equipment_maintenance_history ADD FOREIGN KEY (equipment_id) REFERENCES branch_equipments(id);
    CREATE UNIQUE INDEX maintenance_occurrence ON equipment_maintenance_history(company_id, schedule_id, occurrence_key);`);
  // Projection-only subset; canonical exception lifecycle is tested separately.
  await pg.exec(`CREATE TABLE exceptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), company_id uuid, branch_id uuid,
    subject_type text, subject_id text, status text DEFAULT 'OPEN', metadata jsonb DEFAULT '{}', updated_at timestamp DEFAULT now())`);
});

async function maintenanceFixture() {
  const asset = await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined }, "actor");
  const [order] = await state.db.insert(equipmentMaintenanceHistory).values({
    companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", status: "SCHEDULED",
    description: "Revisión", scheduledDate: new Date("2026-11-01T12:00:00Z"), createdBy: "actor",
  }).returning();
  return { asset, order };
}

describe("Calendar range SQL", () => {
  it("returns a distant visible month and keeps business-midnight boundaries", async () => {
    const { asset, order } = await maintenanceFixture();
    await state.db.update(equipmentMaintenanceHistory).set({ scheduledDate: new Date("2028-03-01T05:59:59Z"), status: "COMPLETED" }).where(eq(equipmentMaintenanceHistory.id, order.id));
    await state.db.insert(equipmentMaintenanceHistory).values({ companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", description: "Fuera", scheduledDate: new Date("2028-03-01T06:00:00Z"), createdBy: "actor" });
    const result = await getCalendar(new NextRequest("http://localhost/api/equipment/maintenance/upcoming?branchId=ALL&start=2028-02-01&end=2028-02-29"));
    expect(result.status).toBe(200);
    const body = await result.json();
    expect(body.data).toHaveLength(1); expect(body.data[0].maintenance.id).toBe(order.id);
    expect(body.data[0].equipment.id).toBe(asset.id);
  });
  it("does not join another tenant's asset and rejects malformed ranges", async () => {
    const { asset, order } = await maintenanceFixture();
    await state.db.update(branchEquipments).set({ companyId: "33333333-3333-4333-8333-333333333333" }).where(eq(branchEquipments.id, asset.id));
    const result = await getCalendar(new NextRequest("http://localhost/api/equipment/maintenance/upcoming?start=2026-11-01&end=2026-11-02&branchId=ALL"));
    expect((await result.json()).data).toEqual([]);
    const invalid = await getCalendar(new NextRequest("http://localhost/api/equipment/maintenance/upcoming?days=garbage"));
    expect(invalid.status).toBe(400); expect(order.id).toBeTruthy();
  });
});

describe("Maintenance lifecycle transactions", () => {
  it("keeps estimates, actual intervention and downtime independent through creation and closure", async () => {
    const { asset } = await maintenanceFixture();
    const created = await createMaintenance(new NextRequest("http://localhost/api/equipment/maintenance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ equipmentId: asset.id, maintenanceType: "PREVENTIVE", scheduledDate: "2027-01-01T12:00:00Z", description: "Medir", estimatedDurationMinutes: 90 }) }));
    expect(created.status).toBe(201);
    const row = (await created.json()).data;
    expect(row.actualDurationMinutes).toBeNull(); expect(row.downtimeMinutes).toBeNull(); expect(row.durationMinutes).toBeNull();
    const send = () => closeMaintenance(new NextRequest(`http://localhost/api/equipment/${asset.id}/maintenance`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maintenanceId: row.id, workPerformed: "Terminado", actualDurationMinutes: 30, downtimeMinutes: 0 }) }), { params: Promise.resolve({ id: asset.id }) });
    expect((await send()).status).toBe(200); expect((await send()).status).toBe(200);
    const [stored] = await state.db.select().from(equipmentMaintenanceHistory).where(eq(equipmentMaintenanceHistory.id, row.id));
    expect(stored).toMatchObject({ estimatedDurationMinutes: 90, actualDurationMinutes: 30, downtimeMinutes: 0, durationMinutes: 30 });
    await expect(equipmentService.completeMaintenance(row.id, companyId, { workPerformed: "Terminado", downtimeMinutes: 1 }, "actor")).rejects.toMatchObject({ statusCode: 409 });
  });
  it("snapshots recurring estimates and does not infer actual values for legacy rows", async () => {
    const { asset, order } = await maintenanceFixture();
    await state.db.update(equipmentMaintenanceHistory).set({ status: "COMPLETED", durationMinutes: 90 }).where(eq(equipmentMaintenanceHistory.id, order.id));
    const legacy = await equipmentService.getMaintenanceHistory(asset.id, companyId);
    expect(legacy[0]).toMatchObject({ durationMinutes: 90, actualDurationMinutes: null, downtimeMinutes: null });
    await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "WEEKLY", tasks: ["Limpiar"], estimatedDurationMinutes: 120, nextScheduledDate: new Date("2027-01-01T12:00:00Z") });
    await generateDueMaintenanceOrders({ companyId, now: new Date("2027-01-01T13:00:00Z") });
    const rows = await state.db.select().from(equipmentMaintenanceHistory);
    expect(rows.find(r => r.scheduleId)).toMatchObject({ estimatedDurationMinutes: 120, actualDurationMinutes: null, durationMinutes: null, downtimeMinutes: null });
  });
  it.each([-1, 1.5, 2147483648])("rejects invalid measurements %s without closing", async value => {
    const { order } = await maintenanceFixture();
    for (const key of ["actualDurationMinutes", "downtimeMinutes"]) await expect(equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Terminado", [key]: value }, "actor")).rejects.toMatchObject({ statusCode: 400 });
    expect((await state.db.select().from(equipmentMaintenanceHistory))[0].status).toBe("SCHEDULED");
  });
  it("supports explicit completion anchoring and expires only the latest occurrence", async () => {
    const asset = await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined }, "actor");
    const schedule = await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "WEEKLY", tasks: ["Limpiar"], nextScheduledDate: new Date("2026-11-28T12:00:00Z"), effectiveUntil: new Date("2026-12-10T12:00:00Z") });
    await generateDueMaintenanceOrders({ companyId, now: new Date("2026-11-28T13:00:00Z") });
    const [order] = await state.db.select().from(equipmentMaintenanceHistory);
    const result = await completeScheduledMaintenanceOrder({ companyId, branchId, orderId: order.id, actorId: "actor", workPerformed: "Hecho", completedDate: new Date("2026-12-05T15:00:00Z"), anchorMode: "COMPLETED_DATE" });
    expect(result.nextScheduledDate).toBeNull();
    const [stored] = await state.db.select().from(equipmentMaintenanceSchedules).where(eq(equipmentMaintenanceSchedules.id, schedule.id));
    expect(stored.isActive).toBe(false); expect(stored.nextScheduledDate).toBeNull();
  });
  it.each([false, true])("closes through the public route with real SQL and safe retries (recurring: %s)", async recurring => {
    const { asset, order } = await maintenanceFixture();
    if (recurring) {
      const [schedule] = await state.db.insert(equipmentMaintenanceSchedules).values({ companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", frequency: "MONTHLY", tasks: ["Revisar"], nextScheduledDate: new Date("2027-03-01T12:00:00Z"), createdBy: "actor" }).returning();
      await state.db.update(equipmentMaintenanceHistory).set({ scheduleId: schedule.id }).where(eq(equipmentMaintenanceHistory.id, order.id));
    }
    const send = () => closeMaintenance(new NextRequest(`http://localhost/api/equipment/${asset.id}/maintenance`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ maintenanceId: order.id, workPerformed: "Cierre público", partsCost: 125075, laborCost: 0, durationMinutes: null, documents: ["report.pdf"], approvedBy: "spoofed" }),
    }), { params: Promise.resolve({ id: asset.id }) });
    const a = await send(); const b = await send();
    expect(a.status).toBe(200); expect(b.status).toBe(200);
    const [stored] = await state.db.select().from(equipmentMaintenanceHistory);
    expect(stored.approvedBy).toBe("actor"); expect(stored.totalCost).toBe(125075);
    expect(stored.documents).toEqual(["report.pdf"]); expect((await counts()).orders).toBe(1);
  });
  it("closes once and rejects contradictory retries", async () => {
    const { asset, order } = await maintenanceFixture();
    const close = () => completeScheduledMaintenanceOrder({ companyId, branchId, orderId: order.id, actorId: "actor",
      workPerformed: "Revisión realizada", partsCost: 1000, laborCost: 2500, durationMinutes: 30 });
    const [a, b] = await Promise.all([close(), close()]);
    expect(a.order.completedDate).toEqual(b.order.completedDate);
    expect(a.order.totalCost).toBe(3500);
    expect((await counts()).orders).toBe(1);
    await expect(equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Otro trabajo" }, "actor")).rejects.toMatchObject({ statusCode: 409 });
    const [updated] = await state.db.select().from(branchEquipments).where(eq(branchEquipments.id, asset.id));
    expect(updated.lastMaintenanceDate).toEqual(a.order.completedDate);
    expect(updated.nextMaintenanceDate).toBeNull();
  });
  it("rejects an incoherent total and preserves open state", async () => {
    const { order } = await maintenanceFixture();
    await expect(equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Hecho", partsCost: 100, laborCost: 50, totalCost: 999 }, "actor")).rejects.toMatchObject({ statusCode: 400 });
    const [stored] = await state.db.select().from(equipmentMaintenanceHistory);
    expect(stored.status).toBe("SCHEDULED");
  });
  it("requires correcting invalid legacy costs before closure", async () => {
    const { order } = await maintenanceFixture();
    await state.db.update(equipmentMaintenanceHistory).set({ partsCost: -100 }).where(eq(equipmentMaintenanceHistory.id, order.id));
    await expect(equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Hecho" }, "actor")).rejects.toMatchObject({ statusCode: 400 });
    const corrected = await equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Hecho", partsCost: 0 }, "actor");
    expect(corrected.totalCost).toBe(0);
  });
  it("does not rewind a later recurring cursor and uses the earliest of two schedules", async () => {
    const { asset, order } = await maintenanceFixture();
    const schedules = await state.db.insert(equipmentMaintenanceSchedules).values([
      { companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", frequency: "MONTHLY", tasks: ["Revisar"], nextScheduledDate: new Date("2027-03-01T12:00:00Z"), createdBy: "actor" },
      { companyId, branchId, equipmentId: asset.id, maintenanceType: "CLEANING", frequency: "MONTHLY", tasks: ["Limpiar"], nextScheduledDate: new Date("2027-02-15T12:00:00Z"), createdBy: "actor" },
    ]).returning();
    await state.db.update(equipmentMaintenanceHistory).set({ scheduleId: schedules[0].id }).where(eq(equipmentMaintenanceHistory.id, order.id));
    const result = await completeScheduledMaintenanceOrder({ companyId, branchId, orderId: order.id, actorId: "actor", workPerformed: "Hecho", completedDate: new Date("2026-12-20T12:00:00Z") });
    expect(result.nextScheduledDate).toEqual(new Date("2027-02-15T12:00:00Z"));
    const [unchanged] = await state.db.select().from(equipmentMaintenanceSchedules).where(eq(equipmentMaintenanceSchedules.id, schedules[0].id));
    expect(unchanged.nextScheduledDate).toEqual(new Date("2027-03-01T12:00:00Z"));
  });
  it("rolls back history and cursor if updating the asset fails", async () => {
    const { asset, order } = await maintenanceFixture();
    const [schedule] = await state.db.insert(equipmentMaintenanceSchedules).values({ companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", frequency: "MONTHLY", tasks: ["Revisar"], nextScheduledDate: order.scheduledDate, createdBy: "actor" }).returning();
    await state.db.update(equipmentMaintenanceHistory).set({ scheduleId: schedule.id }).where(eq(equipmentMaintenanceHistory.id, order.id));
    await pg.exec(`CREATE FUNCTION reject_asset_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected asset failure'; END; $$;
      CREATE TRIGGER fail_asset_update BEFORE UPDATE ON branch_equipments FOR EACH ROW EXECUTE FUNCTION reject_asset_update();`);
    try {
      await expect(equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Hecho" }, "actor")).rejects.toThrow();
      const [stored] = await state.db.select().from(equipmentMaintenanceHistory);
      const [cursor] = await state.db.select().from(equipmentMaintenanceSchedules);
      expect(stored.status).toBe("SCHEDULED"); expect(cursor.nextScheduledDate).toEqual(order.scheduledDate);
    } finally { await pg.exec("DROP TRIGGER fail_asset_update ON branch_equipments; DROP FUNCTION reject_asset_update()"); }
  });
  it("keeps pending overdue visits before future recurrences and never records estimated duration as real", async () => {
    const { asset, order } = await maintenanceFixture();
    const schedule = await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "MONTHLY", tasks: ["Limpiar"], estimatedDurationMinutes: 90, nextScheduledDate: new Date("2026-12-01T12:00:00Z") });
    const result = await generateDueMaintenanceOrders({ companyId, now: new Date("2026-12-02T12:00:00Z") });
    expect(result.created).toBe(1);
    const [stored] = await state.db.select().from(branchEquipments);
    expect(stored.nextMaintenanceDate).toEqual(order.scheduledDate);
    const [generated] = await state.db.select().from(equipmentMaintenanceHistory).where(eq(equipmentMaintenanceHistory.scheduleId, schedule.id));
    expect(generated.durationMinutes).toBeNull();
  });
  it("creates a manual follow-up once across identical retries", async () => {
    const { order } = await maintenanceFixture();
    const close = () => equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Hecho", nextMaintenanceDate: new Date("2030-01-01T12:00:00Z"), beforePhotos: ["before.jpg"], documents: ["report.pdf"] }, "actor");
    const a = await close(); const b = await close();
    expect(a.completedDate).toEqual(b.completedDate); expect((await counts()).orders).toBe(2);
    expect(b.documents).toEqual(["report.pdf"]);
  });
  it("rejects foreign companies and branches without closing", async () => {
    const { order } = await maintenanceFixture();
    await expect(completeScheduledMaintenanceOrder({ companyId, branchId: "other", orderId: order.id, actorId: "actor", workPerformed: "Hecho" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(completeScheduledMaintenanceOrder({ companyId: "11111111-1111-4111-8111-111111111112", branchId, orderId: order.id, actorId: "actor", workPerformed: "Hecho" })).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("Disposal and generation", () => {
  it("rolls back cancellation and alert dismissal when disposal fails", async () => {
    const { asset, order } = await maintenanceFixture();
    await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "MONTHLY", tasks: ["Limpiar"], nextScheduledDate: order.scheduledDate });
    await state.db.insert(equipmentAlerts).values({ companyId, branchId, equipmentId: asset.id, alertType: "MAINTENANCE_DUE", title: "Pendiente" });
    await pg.exec(`CREATE FUNCTION reject_disposal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected disposal failure'; END; $$;
      CREATE TRIGGER fail_disposal BEFORE UPDATE ON branch_equipments FOR EACH ROW EXECUTE FUNCTION reject_disposal();`);
    try {
      await expect(equipmentService.deleteEquipment(asset.id, companyId, "actor")).rejects.toThrow();
      const [stored] = await state.db.select().from(equipmentMaintenanceHistory);
      const [schedule] = await state.db.select().from(equipmentMaintenanceSchedules);
      const [alert] = await state.db.select().from(equipmentAlerts);
      expect(stored.status).toBe("SCHEDULED"); expect(schedule.isActive).toBe(true); expect(alert.status).toBe("ACTIVE");
    } finally { await pg.exec("DROP TRIGGER fail_disposal ON branch_equipments; DROP FUNCTION reject_disposal()"); }
  });
  it("preserves completed history after disposal and reports the retired count", async () => {
    const { asset, order } = await maintenanceFixture();
    await equipmentService.completeMaintenance(order.id, companyId, { workPerformed: "Historial real" }, "actor");
    await equipmentService.deleteEquipment(asset.id, companyId, "actor");
    const [stored] = await state.db.select().from(equipmentMaintenanceHistory);
    expect(stored.status).toBe("COMPLETED"); expect(stored.workPerformed).toBe("Historial real");
    expect(await equipmentService.getEquipmentStats(branchId, companyId)).toMatchObject({ total: 1, disposed: 1, active: 0 });
  });
  it("disposes atomically, cancels pending visits, and is repeatable", async () => {
    const { asset, order } = await maintenanceFixture();
    const schedule = await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "MONTHLY", tasks: ["Limpiar"], nextScheduledDate: order.scheduledDate });
    await state.db.insert(equipmentAlerts).values({ companyId, branchId, equipmentId: asset.id, alertType: "MAINTENANCE_DUE", title: "Pendiente" });
    const a = await equipmentService.deleteEquipment(asset.id, companyId, "actor");
    const b = await equipmentService.deleteEquipment(asset.id, companyId, "actor");
    expect(a.updatedAt).toEqual(b.updatedAt); expect(a.nextMaintenanceDate).toBeNull();
    const [stored] = await state.db.select().from(equipmentMaintenanceHistory);
    expect(stored.status).toBe("CANCELLED"); expect(stored.findings).toContain("baja");
    expect((await generateDueMaintenanceOrders({ companyId })).created).toBe(0);
    await expect(updateMaintenanceSchedule({ companyId, branchId, scheduleId: schedule.id, actorId: "actor", patch: { isActive: true } })).rejects.toMatchObject({ statusCode: 409 });
    await expect(equipmentService.createMaintenance({ companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", description: "Nueva", scheduledDate: new Date() }, "actor")).rejects.toMatchObject({ statusCode: 409 });
    const [alert] = await state.db.select().from(equipmentAlerts); expect(alert.status).toBe("DISMISSED");
  });
  it("rejects disposal during work and preserves all related state", async () => {
    const { asset, order } = await maintenanceFixture();
    await state.db.update(equipmentMaintenanceHistory).set({ status: "IN_PROGRESS" }).where(eq(equipmentMaintenanceHistory.id, order.id));
    await expect(equipmentService.deleteEquipment(asset.id, companyId, "actor")).rejects.toMatchObject({ statusCode: 409 });
    const [stored] = await state.db.select().from(branchEquipments); expect(stored.status).toBe("ACTIVE");
  });
  it("generation and disposal leave no scheduled work on a retired asset", async () => {
    const { asset, order } = await maintenanceFixture();
    await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "MONTHLY", tasks: ["Limpiar"], nextScheduledDate: order.scheduledDate });
    await Promise.all([generateDueMaintenanceOrders({ companyId }), equipmentService.deleteEquipment(asset.id, companyId, "actor")]);
    const rows = await state.db.select().from(equipmentMaintenanceHistory);
    expect(rows.every(row => row.status === "CANCELLED")).toBe(true);
    expect((await generateDueMaintenanceOrders({ companyId })).created).toBe(0);
  });
  it("rechecks disposal after candidate discovery and disables stale active schedules", async () => {
    const { asset, order } = await maintenanceFixture();
    const schedule = await createMaintenanceSchedule({ companyId, branchId, equipmentId: asset.id, actorId: "actor", maintenanceType: "CLEANING", frequency: "MONTHLY", tasks: ["Limpiar"], nextScheduledDate: order.scheduledDate });
    await equipmentService.deleteEquipment(asset.id, companyId, "actor");
    await state.db.update(equipmentMaintenanceSchedules).set({ isActive: true, effectiveUntil: new Date("2026-10-01T12:00:00Z") }).where(eq(equipmentMaintenanceSchedules.id, schedule.id));
    expect((await generateDueMaintenanceOrders({ companyId })).created).toBe(0);
    const [stored] = await state.db.select().from(equipmentMaintenanceSchedules); expect(stored.isActive).toBe(false);
    await expect(equipmentService.updateEquipment(asset.id, companyId, { status: "ACTIVE" }, "actor")).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe("Alert scope and persisted actions", () => {
  it("does not expose a foreign asset through a malformed alert reference", async () => {
    const foreign = await equipmentService.createEquipment({ ...input, companyId: "11111111-1111-4111-8111-111111111112", branchId: "22222222-2222-4222-8222-222222222223", nextMaintenanceDate: undefined, name: "Privado" }, "actor");
    await state.db.insert(equipmentAlerts).values({ companyId, branchId, equipmentId: foreign.id, alertType: "MAINTENANCE_DUE", title: "Referencia heredada" });
    const [row] = await listEquipmentAlerts(companyId, { kind: "ALL" });
    expect(row.equipment).toBeNull();
  });
  it("projects resolved source status without certifying the exception", async () => {
    const [alert] = await state.db.insert(equipmentAlerts).values({ companyId, branchId, alertType: "SERVICE_DUE", title: "Revisar" }).returning();
    await pg.query("INSERT INTO exceptions(company_id, branch_id, subject_type, subject_id, metadata) VALUES ($1,$2,'equipment_alert',$3,$4)", [companyId, branchId, alert.id, JSON.stringify({ sourceStatus: "ACTIVE", preserve: "metadata" })]);
    await changeEquipmentAlert({ id: alert.id, companyId, scope: { kind: "ALL" }, actorId: "actor", action: "RESOLVE", notes: "Hecho" });
    const { equipmentAlertAdapter } = await import("@/lib/services/exception-adapters/equipment-alert");
    expect(await equipmentAlertAdapter.run({ companyId })).toBe(0);
    const result = await pg.query<{ status: string; metadata: object }>("SELECT status, metadata FROM exceptions");
    expect(result.rows[0]).toEqual({ status: "OPEN", metadata: { sourceStatus: "RESOLVED", preserve: "metadata" } });
  });
  it("lists ACTIVE and ACKNOWLEDGED alerts with real HTTP data and stable retries", async () => {
    const { asset } = await maintenanceFixture();
    const [alert] = await state.db.insert(equipmentAlerts).values({ companyId, branchId, equipmentId: asset.id, alertType: "MAINTENANCE_DUE", title: "Revisar horno" }).returning();
    const response = await getAlerts(new NextRequest("http://localhost/api/equipment/alerts?branchId=ALL"));
    expect(response.status).toBe(200); expect((await response.json()).data.alerts[0].equipment.name).toBe("Horno");
    const mutate = (action: string, notes?: string) => patchAlert(new NextRequest(`http://localhost/api/equipment/alerts/${alert.id}?branchId=ALL`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, notes }),
    }), { params: Promise.resolve({ id: alert.id }) });
    expect((await mutate("ACKNOWLEDGE")).status).toBe(200);
    const [acknowledged] = await state.db.select().from(equipmentAlerts);
    expect((await mutate("ACKNOWLEDGE")).status).toBe(200);
    const [repeat] = await state.db.select().from(equipmentAlerts);
    expect(repeat.acknowledgedAt).toEqual(acknowledged.acknowledgedAt);
    expect((await listEquipmentAlerts(companyId, { kind: "ALL" }))[0].status).toBe("ACKNOWLEDGED");
    expect((await mutate("RESOLVE")).status).toBe(400);
    expect((await mutate("RESOLVE", "Equipo revisado")).status).toBe(200);
    const [resolved] = await state.db.select().from(equipmentAlerts);
    expect(resolved.resolvedBy).toBe("actor");
    expect((await mutate("RESOLVE", "Equipo revisado")).status).toBe(200);
    expect((await mutate("RESOLVE", "Otra resolución")).status).toBe(409);
    expect(await listEquipmentAlerts(companyId, { kind: "ALL" })).toEqual([]);
  });
  it("never reads or mutates foreign-company or out-of-branch alerts", async () => {
    const [a, b] = await state.db.insert(equipmentAlerts).values([
      { companyId, branchId, alertType: "SERVICE_DUE", title: "Propia" },
      { companyId: "11111111-1111-4111-8111-111111111112", branchId, alertType: "SERVICE_DUE", title: "Ajena" },
    ]).returning();
    expect((await listEquipmentAlerts(companyId, { kind: "ALL" })).map(row => row.id)).toEqual([a.id]);
    expect(await listEquipmentAlerts(companyId, { kind: "NONE" })).toEqual([]);
    expect(await listEquipmentAlerts(companyId, { kind: "BRANCH", branchId: "22222222-2222-4222-8222-222222222223" })).toEqual([]);
    await expect(changeEquipmentAlert({ id: b.id, companyId, scope: { kind: "ALL" }, actorId: "actor", action: "ACKNOWLEDGE" })).rejects.toMatchObject({ statusCode: 404 });
    await expect(changeEquipmentAlert({ id: a.id, companyId, scope: { kind: "BRANCH", branchId: "other" }, actorId: "actor", action: "ACKNOWLEDGE" })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe("Warranty registration and expiry detector", () => {
  const year = new Date().getUTCFullYear() + 2;
  const period = { startDate: new Date(`${year}-01-01T00:00:00Z`), endDate: new Date(`${year}-01-15T00:00:00Z`) };
  it("catches a zero-day warranty when the first scan occurs after expiration", async () => {
    const { asset } = await maintenanceFixture();
    await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Fabricante", alertDaysBefore: 0 }, "actor");
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-16T12:00:00Z`) })).created).toBe(1);
    const [alert] = await state.db.select().from(equipmentAlerts); expect(alert.title).toBe("Garantía vencida");
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-17T12:00:00Z`) })).created).toBe(0);
  });
  it("refreshes an open warning at expiration without resetting acknowledgement", async () => {
    const { asset } = await maintenanceFixture();
    const warranty = await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Fabricante" }, "actor");
    await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-02T12:00:00Z`) });
    await changeEquipmentAlert({ id: warrantyExpirationAlertId(warranty.id), companyId, scope: { kind: "ALL" }, actorId: "actor", action: "ACKNOWLEDGE" });
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-16T12:00:00Z`) })).created).toBe(0);
    const [alert] = await state.db.select().from(equipmentAlerts); expect(alert.title).toBe("Garantía vencida"); expect(alert.status).toBe("ACKNOWLEDGED");
  });
  it("restricts a company-specific sweep to that company's warranties", async () => {
    const { asset } = await maintenanceFixture();
    const foreignCompany = "11111111-1111-4111-8111-111111111112";
    const foreign = await equipmentService.createEquipment({ ...input, companyId: foreignCompany, branchId: "22222222-2222-4222-8222-222222222223", nextMaintenanceDate: undefined }, "actor");
    await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Propia" }, "actor");
    await equipmentService.createWarranty({ ...period, companyId: foreignCompany, equipmentId: foreign.id, provider: "Ajena" }, "actor");
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-02T12:00:00Z`) })).created).toBe(1);
    const rows = await state.db.select().from(equipmentAlerts); expect(rows).toHaveLength(1); expect(rows[0].companyId).toBe(companyId);
  });
  it("creates a warranty only once through HTTP and rejects a changed retry", async () => {
    const { asset } = await maintenanceFixture();
    const send = (provider = "Fabricante", documentUrl: string | null = "/uploads/warranty.pdf") => registerWarranty(new NextRequest(`http://localhost/api/equipment/${asset.id}/warranty`, {
      method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": "44444444-4444-4444-8444-444444444444" },
      body: JSON.stringify({ provider, startDate: period.startDate.toISOString(), endDate: period.endDate.toISOString(), alertDaysBefore: 0, warrantyDocumentUrl: documentUrl ?? undefined }),
    }), { params: Promise.resolve({ id: asset.id }) });
    const [a, b] = await Promise.all([send(), send()]);
    expect(a.status).toBe(201); expect(b.status).toBe(201);
    expect((await a.json()).data.id).toBe((await b.json()).data.id);
    expect(await state.db.select().from(equipmentWarranties)).toHaveLength(1);
    expect((await send("Otro fabricante")).status).toBe(409);
    expect((await send("Fabricante", null)).status).toBe(409);
  });
  it("honors zero days and differentiates warranties on the same asset without new migrations", async () => {
    const { asset } = await maintenanceFixture();
    const first = await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Uno", alertDaysBefore: 0 }, "actor");
    const second = await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Dos", alertDaysBefore: 0 }, "actor");
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-14T12:00:00Z`) })).created).toBe(0);
    const now = new Date(`${year}-01-15T12:00:00Z`);
    const results = await Promise.all([generateWarrantyExpirationAlerts({ companyId, now }), generateWarrantyExpirationAlerts({ companyId, now })]);
    expect(results.reduce((sum, row) => sum + row.created, 0)).toBe(2);
    const rows = await state.db.select().from(equipmentAlerts);
    expect(rows.map(row => row.id).sort()).toEqual([warrantyExpirationAlertId(first.id), warrantyExpirationAlertId(second.id)].sort());
    expect(rows.every(row => row.title === "La garantía vence hoy")).toBe(true);
  });
  it("does not recreate resolved alerts and expires the warranty the following civil day", async () => {
    const { asset } = await maintenanceFixture();
    const warranty = await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Fabricante", alertDaysBefore: 30 }, "actor");
    await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-02T12:00:00Z`) });
    const id = warrantyExpirationAlertId(warranty.id);
    await changeEquipmentAlert({ id, companyId, scope: { kind: "ALL" }, actorId: "actor", action: "RESOLVE", notes: "Renovación revisada" });
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-16T12:00:00Z`) })).created).toBe(0);
    const [stored] = await state.db.select().from(equipmentWarranties); expect(stored.status).toBe("EXPIRED");
    const [alert] = await state.db.select().from(equipmentAlerts); expect(alert.status).toBe("RESOLVED"); expect(alert.resolutionNotes).toBe("Renovación revisada");
  });
  it("keeps historical warranties visible and skips retired equipment", async () => {
    const { asset } = await maintenanceFixture();
    await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Vigente" }, "actor");
    await equipmentService.createWarranty({ companyId, equipmentId: asset.id, provider: "Histórica", startDate: new Date("2020-01-01"), endDate: new Date("2020-12-31") }, "actor");
    const detail = await equipmentService.getEquipmentWithDetails(asset);
    expect(detail.warranties).toHaveLength(2); expect(detail.warranties.some(row => row.status === "EXPIRED")).toBe(true);
    await equipmentService.deleteEquipment(asset.id, companyId, "actor");
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-15T12:00:00Z`) })).created).toBe(0);
  });
  it("rolls back the alert when updating warranty flags fails", async () => {
    const { asset } = await maintenanceFixture();
    await equipmentService.createWarranty({ ...period, companyId, equipmentId: asset.id, provider: "Fabricante" }, "actor");
    await pg.exec(`CREATE FUNCTION fail_warranty_flags() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected warranty failure'; END; $$;
      CREATE TRIGGER reject_warranty_update BEFORE UPDATE ON equipment_warranties FOR EACH ROW EXECUTE FUNCTION fail_warranty_flags();`);
    try {
      await expect(generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-15T12:00:00Z`) })).rejects.toThrow();
      expect(await state.db.select().from(equipmentAlerts)).toHaveLength(0);
    } finally { await pg.exec("DROP TRIGGER reject_warranty_update ON equipment_warranties; DROP FUNCTION fail_warranty_flags()"); }
    expect((await generateWarrantyExpirationAlerts({ companyId, now: new Date(`${year}-01-15T12:00:00Z`) })).created).toBe(1);
  });
});
beforeEach(async () => { await pg.exec("TRUNCATE equipment_maintenance_history, equipment_maintenance_schedules, equipment_alerts, equipment_warranties, branch_compliance_services, branch_equipments, equipment_catalog, service_providers, exceptions CASCADE"); });
afterAll(async () => { await pg.close(); });

async function counts() {
  const result = await pg.query<{ catalogs: number; assets: number; orders: number }>(`SELECT
    (SELECT count(*)::int FROM equipment_catalog) catalogs,
    (SELECT count(*)::int FROM branch_equipments) assets,
    (SELECT count(*)::int FROM equipment_maintenance_history) orders`);
  return result.rows[0];
}

describe("Equipment create transaction (embedded PostgreSQL)", () => {
  it("creates one asset, catalog and scheduled order together", async () => {
    const row = await equipmentService.createEquipment(input, "actor");
    expect(row.catalogId).toBeTruthy();
    expect(await counts()).toEqual({ catalogs: 1, assets: 1, orders: 1 });
  });
  it("rolls back new catalog and asset when the initial order fails", async () => {
    await pg.exec(`CREATE FUNCTION reject_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected failure'; END; $$;
      CREATE TRIGGER fail_order BEFORE INSERT ON equipment_maintenance_history FOR EACH ROW EXECUTE FUNCTION reject_order();`);
    try {
      await expect(equipmentService.createEquipment(input, "actor")).rejects.toThrow();
      expect(await counts()).toEqual({ catalogs: 0, assets: 0, orders: 0 });
    } finally { await pg.exec("DROP TRIGGER fail_order ON equipment_maintenance_history; DROP FUNCTION reject_order()"); }
  });
  it("preserves a reused catalog after an order failure and permits retry", async () => {
    const [catalog] = await state.db.insert(equipmentCatalog).values({ companyId, name: "Horno", type: "OVEN", createdBy: "actor" }).returning();
    await pg.exec("ALTER TABLE equipment_maintenance_history ADD CONSTRAINT fail_description CHECK (description = 'not allowed')");
    try {
      await expect(equipmentService.createEquipment(input, "actor")).rejects.toThrow();
      expect(await counts()).toEqual({ catalogs: 1, assets: 0, orders: 0 });
    } finally { await pg.exec("ALTER TABLE equipment_maintenance_history DROP CONSTRAINT fail_description"); }
    const row = await equipmentService.createEquipment(input, "actor");
    expect(row.catalogId).toBe(catalog.id);
    expect(await counts()).toEqual({ catalogs: 1, assets: 1, orders: 1 });
  });
  it("does not create a scheduled order without a next maintenance date", async () => {
    await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined }, "actor");
    expect(await counts()).toEqual({ catalogs: 1, assets: 1, orders: 0 });
  });
  it("combines SQL filters with company and branch scope", async () => {
    const otherBranch = "22222222-2222-4222-8222-222222222223";
    await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined, status: "ACTIVE" }, "actor");
    await equipmentService.createEquipment({ ...input, equipmentCode: "FREE-1", name: "Congelador", type: "FREEZER", status: "INACTIVE", nextMaintenanceDate: undefined }, "actor");
    await equipmentService.createEquipment({ ...input, branchId: otherBranch, equipmentCode: "OTHER", nextMaintenanceDate: undefined }, "actor");
    await equipmentService.createEquipment({ ...input, companyId: "11111111-1111-4111-8111-111111111112", equipmentCode: "FOREIGN", nextMaintenanceDate: undefined }, "actor");
    const rows = await equipmentService.getEquipmentByScope({ companyId, scope: { kind: "BRANCH", branchId }, filters: { status: "ACTIVE", type: "OVEN" } });
    expect(rows.map(row => row.equipmentCode)).toEqual(["HOR-1"]);
    expect(await equipmentService.getEquipmentByScope({ companyId, scope: { kind: "BRANCH", branchId }, filters: { status: "ACTIVE", type: "FREEZER" } })).toEqual([]);
  });
  it("persists an internal order through the real route without false last-maintenance data", async () => {
    const row = await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined }, "actor");
    const response = await createMaintenance(new NextRequest("http://localhost/api/equipment/maintenance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId: row.id, providerId: "", maintenanceType: "PREVENTIVE", description: "Interno", scheduledDate: "2027-01-15T12:00:00Z" }),
    }));
    expect(response.status).toBe(201);
    expect(await counts()).toEqual({ catalogs: 1, assets: 1, orders: 1 });
    const [order] = await state.db.select().from(equipmentMaintenanceHistory);
    expect(order.status).toBe("SCHEDULED"); expect(order.durationMinutes).toBeNull();
    const [asset] = await state.db.select().from(branchEquipments);
    expect(asset.lastMaintenanceDate).toBeNull();
  });
  it("rejects a real foreign-company provider and snapshots an authorized one", async () => {
    const row = await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined }, "actor");
    const [foreign, authorized] = await state.db.insert(serviceProviders).values([
      { companyId: "11111111-1111-4111-8111-111111111112", name: "Ajeno", providerType: "EXTERNAL", services: [], createdBy: "actor" },
      { companyId, name: "Autorizado", phone: "555", providerType: "EXTERNAL", services: [], createdBy: "actor" },
    ]).returning();
    const send = (providerId: string) => createMaintenance(new NextRequest("http://localhost/api/equipment/maintenance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId: row.id, providerType: "EXTERNAL", providerId, maintenanceType: "PREVENTIVE", description: "Externo", scheduledDate: "2027-01-15T12:00:00Z" }),
    }));
    expect((await send(foreign.id)).status).toBe(400);
    expect((await counts()).orders).toBe(0);
    expect((await send(authorized.id)).status).toBe(201);
    const [order] = await state.db.select().from(equipmentMaintenanceHistory);
    expect(order.providerName).toBe("Autorizado"); expect(order.providerContact).toBe("555");
  });
});
