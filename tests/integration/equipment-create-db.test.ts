import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableColumns, getTableName, SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { branchEquipments, equipmentCatalog, equipmentMaintenanceHistory, serviceProviders } from "@/lib/db/schema/equipment";

const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof drizzle> }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: "ADMIN", branchId: null } }),
  requireTenant: async () => ({ id: "11111111-1111-4111-8111-111111111111", branchId: null }),
}));
import { equipmentService } from "@/lib/services/equipment-service";
import { POST as createMaintenance } from "@/app/api/equipment/maintenance/route";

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
  for (const table of [equipmentCatalog, branchEquipments, equipmentMaintenanceHistory, serviceProviders]) {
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
    ALTER TABLE equipment_maintenance_history ADD FOREIGN KEY (equipment_id) REFERENCES branch_equipments(id);`);
});
beforeEach(async () => { await pg.exec("TRUNCATE equipment_maintenance_history, branch_equipments, equipment_catalog, service_providers CASCADE"); });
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
