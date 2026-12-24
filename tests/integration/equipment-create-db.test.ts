import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableColumns, getTableName, SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { branchEquipments, equipmentCatalog, equipmentMaintenanceHistory, equipmentMaintenanceSchedules, equipmentAlerts, serviceProviders } from "@/lib/db/schema/equipment";

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof drizzle> }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: "ADMIN", branchId: null } }),
  requireTenant: async () => ({ id: "11111111-1111-4111-8111-111111111111", branchId: null }),
}));
import { equipmentService } from "@/lib/services/equipment-service";
import { POST as createMaintenance } from "@/app/api/equipment/maintenance/route";
import { PUT as closeMaintenance } from "@/app/api/equipment/[id]/maintenance/route";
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
  for (const table of [equipmentCatalog, branchEquipments, equipmentMaintenanceHistory, equipmentMaintenanceSchedules, equipmentAlerts, serviceProviders]) {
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
});

async function maintenanceFixture() {
  const asset = await equipmentService.createEquipment({ ...input, nextMaintenanceDate: undefined }, "actor");
  const [order] = await state.db.insert(equipmentMaintenanceHistory).values({
    companyId, branchId, equipmentId: asset.id, maintenanceType: "PREVENTIVE", status: "SCHEDULED",
    description: "Revisión", scheduledDate: new Date("2026-11-01T12:00:00Z"), createdBy: "actor",
  }).returning();
  return { asset, order };
}

describe("Maintenance lifecycle transactions", () => {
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
beforeEach(async () => { await pg.exec("TRUNCATE equipment_maintenance_history, equipment_maintenance_schedules, equipment_alerts, branch_equipments, equipment_catalog, service_providers CASCADE"); });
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
