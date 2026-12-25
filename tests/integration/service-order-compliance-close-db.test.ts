import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq, getTableColumns, getTableName, SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { branchComplianceServices, complianceServiceHistory, serviceOrders, serviceProviders } from "@/lib/db/schema";
const state = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof drizzle> }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
import { signConformity } from "@/lib/services/service-order-service";
const pg = new PGlite();
const companyId = "11111111-1111-4111-8111-111111111111";
const branchId = "22222222-2222-4222-8222-222222222222";
const actor = { id: "manager", role: "GERENTE", displayName: "Gerente" };
beforeAll(async () => {
  state.db = drizzle(pg);
  const dialect = new PgDialect();
  for (const table of [serviceOrders, branchComplianceServices, complianceServiceHistory, serviceProviders]) {
    const columns = Object.values(getTableColumns(table)).map(c => {
      const v = c.default;
      const value = v === undefined ? "" : v instanceof SQL ? dialect.sqlToQuery(v).sql : typeof v === "string" ? `'${v.replaceAll("'", "''")}'` : String(v);
      return `"${c.name}" ${c.columnType === "PgEnumColumn" ? "text" : c.getSQLType()}${c.primary ? " PRIMARY KEY" : ""}${c.notNull ? " NOT NULL" : ""}${value ? ` DEFAULT ${value}` : ""}`;
    });
    await pg.exec(`CREATE TABLE "${getTableName(table)}" (${columns.join(",")})`);
  }
});
beforeEach(async () => { await pg.exec("TRUNCATE service_orders, branch_compliance_services, compliance_service_history, service_providers"); });
afterAll(async () => { await pg.close(); });
async function fixture(linked = true) {
  const [config] = await state.db.insert(branchComplianceServices).values({ companyId, branchId, serviceType: "PEST_CONTROL", serviceName: "Fumigación", frequency: "MONTHLY", createdBy: "actor" }).returning();
  const [order] = await state.db.insert(serviceOrders).values({ companyId, branchId, folio: "OS-1", type: "PREVENTIVO", status: "PENDING_CONFORMITY", complianceServiceId: linked ? config.id : null, createdBy: "actor" }).returning();
  return { config, order };
}
describe("Atomic service-order compliance closure", () => {
  it("signs once, retains signature on concurrent retry and records the next date", async () => {
    const { order } = await fixture();
    const [a,b] = await Promise.all([signConformity(companyId, order.id, actor), signConformity(companyId, order.id, actor)]);
    expect(a.completedAt).toEqual(b.completedAt);
    const rows = await state.db.select().from(complianceServiceHistory);
    expect(rows).toHaveLength(1); expect(rows[0].createdBy).toBe(actor.id);
    const [config] = await state.db.select().from(branchComplianceServices);
    expect(config.lastServiceDate).toEqual(a.completedAt); expect(config.nextServiceDate).toEqual(rows[0].nextDueDate);
    expect(config.nextServiceDate!.getTime()).toBeGreaterThan(a.completedAt!.getTime());
  });
  it.each(["history", "dates"])("rolls back closure and history when %s fails", async target => {
    const { order } = await fixture();
    const ddl = target === "history" ? "ALTER TABLE compliance_service_history ADD CONSTRAINT fail_phase5 CHECK (cost IS NOT NULL AND cost < 0)" : "ALTER TABLE branch_compliance_services ADD CONSTRAINT fail_phase5 CHECK (last_service_date IS NULL)";
    await pg.exec(ddl);
    try {
      await expect(signConformity(companyId, order.id, actor)).rejects.toThrow();
      expect((await state.db.select().from(serviceOrders))[0].status).toBe("PENDING_CONFORMITY");
      expect(await state.db.select().from(complianceServiceHistory)).toHaveLength(0);
    } finally { await pg.exec(`ALTER TABLE ${target === "history" ? "compliance_service_history" : "branch_compliance_services"} DROP CONSTRAINT fail_phase5`); }
    await signConformity(companyId, order.id, actor);
    expect(await state.db.select().from(complianceServiceHistory)).toHaveLength(1);
  });
  it("rejects cross-branch configuration and unauthorized retries", async () => {
    const { order, config } = await fixture();
    await state.db.update(branchComplianceServices).set({ branchId: "33333333-3333-4333-8333-333333333333" }).where(eq(branchComplianceServices.id, config.id));
    await expect(signConformity(companyId, order.id, actor)).rejects.toMatchObject({ statusCode: 409 });
    await expect(signConformity(companyId, order.id, { ...actor, role: "EMPLEADO" })).rejects.toMatchObject({ statusCode: 403 });
    await expect(signConformity("44444444-4444-4444-8444-444444444444", order.id, actor)).rejects.toMatchObject({ statusCode: 404 });
  });
  it("retains the ordinary closure without a linked configuration", async () => {
    const { order } = await fixture(false);
    expect((await signConformity(companyId, order.id, actor)).status).toBe("CLOSED");
    expect(await state.db.select().from(complianceServiceHistory)).toHaveLength(0);
  });
});
