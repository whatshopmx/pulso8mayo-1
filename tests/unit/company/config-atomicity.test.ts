import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { eq, sql } from "drizzle-orm";
const state = vi.hoisted(() => ({ close: async () => {}, invalidate: vi.fn() }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@/lib/db/schema");
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client, { schema }) };
});
vi.mock("@/lib/api/with-auth", () => ({ requireTenantAuth: async () => ({
  tenantId: "aaaaaaaa-0000-4000-8000-000000000001", user: { id: "owner-a", role: "OWNER" },
}) }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: state.invalidate }));
vi.mock("@/lib/services/labor-rules-resolver", () => ({
  resolveLaborLawRules: async () => ({}), mergeCompanyLaborOverride: () => ({ rule: {}, rejectedOverrideFields: [] }),
}));
import { db } from "@/lib/db";
import { companies, tenantOperatingConfig, configChangeLogs } from "@/lib/db/schema";
import { PUT } from "@/app/api/company/operating-config/route";
const companyId = "aaaaaaaa-0000-4000-8000-000000000001";
const payload = { vatRatePercent: 8, courtesyWasteMonthlyCapCents: 123000 };
const save = (data: Record<string, unknown> = payload) => PUT({ json: async () => ({ reason: "Prueba explícita de atomicidad", ...data }) } as never);
beforeAll(async () => {
  for (const table of [companies, tenantOperatingConfig, configChangeLogs]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const raw = column.getSQLType();
      const type = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw) ? raw : "text";
      const primary = (table === companies && column.name === "id") ||
        (table === tenantOperatingConfig && column.name === "company_id") ? " PRIMARY KEY" : "";
      const defaults = column.name === "performed_at" ? " DEFAULT clock_timestamp()" : "";
      return `"${column.name}" ${type}${primary}${defaults}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(",")})`));
  }
}, 60_000);
afterAll(() => state.close());
beforeEach(async () => {
  vi.clearAllMocks();
  await db.execute(sql`DROP TRIGGER IF EXISTS fail_config_audit ON config_change_logs`);
  await db.execute(sql`ALTER TABLE tenant_operating_config DROP CONSTRAINT IF EXISTS reject_limit`);
  await db.execute(sql`TRUNCATE companies, tenant_operating_config, config_change_logs`);
  await db.execute(sql`INSERT INTO companies (id, name, courtesy_waste_monthly_cap_cents) VALUES (${companyId}, 'A', 500000)`);
});
const read = async () => ({
  company: (await db.select({ cap: companies.courtesyWasteMonthlyCapCents }).from(companies).where(eq(companies.id, companyId)))[0],
  config: await db.select().from(tenantOperatingConfig),
  logs: await db.select().from(configChangeLogs),
});
it("commits config, company cap and actor history together; repeats add no audit rows", async () => {
  expect((await save()).status).toBe(200);
  const stored = await read();
  expect(stored.company.cap).toBe(123000);
  expect(stored.config[0].vatRatePercent).toBe("8.00");
  expect(stored.logs).toHaveLength(2);
  expect(stored.logs).toEqual(expect.arrayContaining([
    expect.objectContaining({ companyId, userId: "owner-a", fieldName: "vatRatePercent", oldValue: 16, newValue: 8 }),
    expect.objectContaining({ companyId, userId: "owner-a", fieldName: "courtesyWasteMonthlyCapCents", oldValue: 500000, newValue: 123000 }),
  ]));
  expect(stored.logs.every(row => Number.isFinite(row.performedAt.getTime()))).toBe(true);
  expect(state.invalidate).toHaveBeenCalledOnce();
  expect((await save()).status).toBe(200);
  expect((await read()).logs).toHaveLength(2);
});
it("rolls back both tables when audit insertion fails and permits a clean retry", async () => {
  await db.execute(sql`CREATE OR REPLACE FUNCTION reject_config_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$`);
  await db.execute(sql`CREATE TRIGGER fail_config_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_config_audit()`);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await save()).status).toBe(500);
    expect(await read()).toEqual({ company: { cap: 500000 }, config: [], logs: [] });
    expect(state.invalidate).not.toHaveBeenCalled();
  } finally { quiet.mockRestore(); }
  await db.execute(sql`DROP TRIGGER fail_config_audit ON config_change_logs`);
  expect((await save()).status).toBe(200);
  expect((await read()).logs).toHaveLength(2);
});
it("retains existing config, company cap and history when a later audit insert fails", async () => {
  expect((await save()).status).toBe(200);
  const before = await read();
  await db.execute(sql`CREATE OR REPLACE FUNCTION reject_config_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$`);
  await db.execute(sql`CREATE TRIGGER fail_config_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_config_audit()`);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await save({ vatRatePercent: 9, courtesyWasteMonthlyCapCents: 222000 })).status).toBe(500);
    expect(await read()).toEqual(before);
    expect(state.invalidate).toHaveBeenCalledOnce();
  } finally { quiet.mockRestore(); }
});
it("rolls back the company cap if the config upsert itself fails", async () => {
  await db.execute(sql`ALTER TABLE tenant_operating_config ADD CONSTRAINT reject_limit CHECK (manager_auth_limit_cents <> 999999)`);
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    expect((await save({ managerAuthLimitCents: 999999, courtesyWasteMonthlyCapCents: 222000 })).status).toBe(500);
    expect(await read()).toEqual({ company: { cap: 500000 }, config: [], logs: [] });
    expect(state.invalidate).not.toHaveBeenCalled();
  } finally { quiet.mockRestore(); }
});
it("preserves cache invalidation for existing service callers without an executor", async () => {
  const { upsertTenantOperatingConfig } = await import("@/lib/services/tenant-config-service");
  await upsertTenantOperatingConfig(companyId, { vatRatePercent: "8.00" });
  expect((await read()).config[0].vatRatePercent).toBe("8.00");
  expect(state.invalidate).toHaveBeenCalledOnce();
});
it.each([undefined, null, 42, "", "   ", "abc", "😀😀", "a".repeat(1001)])("rejects missing or invalid reason before writing", async reason => {
  expect((await save({ vatRatePercent: 9, reason })).status).toBe(400);
  expect(await read()).toEqual({ company: { cap: 500000 }, config: [], logs: [] });
  expect(state.invalidate).not.toHaveBeenCalled();
});
it("does not accept metadata without a config field", async () => {
  expect((await save({ reason: "Sin cambio de valores" })).status).toBe(400);
  expect((await read()).logs).toEqual([]);
});
it("stores normalized reason only on actual history, not as a config field or fake diff", async () => {
  expect((await save({ ...payload, reason: "  Cambio manual de límite  " })).status).toBe(200);
  const stored = await read();
  expect(stored.logs.every(row => row.reason === "Cambio manual de límite")).toBe(true);
  expect(stored.logs.some(row => row.fieldName === "reason")).toBe(false);
  expect("reason" in stored.config[0]).toBe(false);
  expect((await save({ ...payload, reason: "Otro motivo sin cambio de valor" })).status).toBe(200);
  expect((await read()).logs).toHaveLength(2);
});
