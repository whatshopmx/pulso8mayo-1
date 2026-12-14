import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
const state = vi.hoisted(() => ({ close: async () => {}, tenantId: "aaaaaaaa-0000-4000-8000-000000000001",
  user: { role: "OWNER" } as { role: string; functionalProfile?: string | null } }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite(); state.close = () => client.close();
  return { db: drizzle(client) };
});
vi.mock("@/lib/api/with-auth", () => ({ requireTenantAuth: async () => ({ tenantId: state.tenantId, user: state.user }) }));
import { db } from "@/lib/db";
import { GET } from "@/app/api/company/operating-config/history/route";
const companyA = "aaaaaaaa-0000-4000-8000-000000000001", companyB = "bbbbbbbb-0000-4000-8000-000000000001";
const read = (query = "") => GET(new Request(`http://localhost/api/company/operating-config/history${query}`));
beforeAll(async () => {
  await db.execute(sql`CREATE TABLE users (id text PRIMARY KEY, company_id uuid, name text, email text)`);
  await db.execute(sql`INSERT INTO users VALUES ('actor-a', ${companyA}, 'Ana', 'private-a@example.test'), ('actor-b', ${companyB}, 'Persona B', 'private-b@example.test')`);
  await db.execute(sql`CREATE TABLE config_change_logs (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid, user_id text, field_name text, old_value jsonb, new_value jsonb, reason text, performed_at timestamp)`);
  await db.execute(sql`INSERT INTO config_change_logs (company_id,user_id,field_name,old_value,new_value,reason,performed_at) VALUES
    (${companyA},'actor-a','managerAuthLimitCents','100000','250000','Revisión A','2026-12-13 10:00:00'),
    (${companyA},'actor-a','vatRatePercent','16','8',NULL,'2026-12-13 09:00:00'),
    (${companyA},'actor-b','pettyCashLimitCents','100','200','Referencia histórica','2026-12-13 08:00:00'),
    (${companyA},'actor-a','recipe_consumption_policy:other','{}','{"secret":"not-config"}','Otra operación','2026-12-13 11:00:00'),
    (${companyB},'actor-b','managerAuthLimitCents','100','500','Revisión B','2026-12-13 12:00:00')`);
}, 60_000);
afterAll(() => state.close());
beforeEach(() => { vi.restoreAllMocks(); state.tenantId = companyA; state.user = { role: "OWNER" }; });
it("returns only own config fields and preserves legacy NULL without foreign author PII", async () => {
  const response = await read(); expect(response.status).toBe(200);
  const { data } = await response.json(); expect(data).toHaveLength(3);
  expect(data[0]).toMatchObject({ fieldName: "managerAuthLimitCents", userName: "Ana", reason: "Revisión A", oldValue: 100000, newValue: 250000 });
  expect(data[1].reason).toBeNull(); expect(data[2].userName).toBeNull();
  expect(JSON.stringify(data)).not.toMatch(/private-|Persona B|not-config/);
});
it.each([{ role: "ADMIN", functionalProfile: "FINANZAS" }, { role: "ADMIN", functionalProfile: "COMPRAS" },
  { role: "ADMIN", functionalProfile: "RH" }, { role: "ADMIN", functionalProfile: "INVALID" },
  { role: "SUPERVISOR" }, { role: "EMPLEADO" }])("denies unauthorized actor before selecting history", async user => {
  state.user = user; const select = vi.spyOn(db, "select");
  expect((await read()).status).toBe(403); expect(select).not.toHaveBeenCalled();
});
it("preserves GERENTE settings read authority", async () => {
  state.user = { role: "GERENTE" }; expect((await read()).status).toBe(200);
});
it("cannot redirect company B to A through a query parameter", async () => {
  state.tenantId = companyB; const { data } = await (await read(`?companyId=${companyA}`)).json();
  expect(data).toHaveLength(1); expect(data[0].reason).toBe("Revisión B");
});
it.each(["0", "101", "abc", "1.5", ""])("rejects invalid limit %s", async limit => {
  expect((await read(`?limit=${limit}`)).status).toBe(400);
});
it("respects a bounded limit and descending date", async () => {
  const { data } = await (await read("?limit=1")).json(); expect(data).toHaveLength(1);
  expect(data[0].fieldName).toBe("managerAuthLimitCents");
});
it("reports read failure without data and recovers on the next request", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const select = vi.spyOn(db, "select").mockImplementationOnce(() => { throw new Error("synthetic history read failure"); });
  try {
    const response = await read(); expect(response.status).toBe(500);
    expect((await response.json()).data).toBeUndefined();
    select.mockRestore(); expect((await read()).status).toBe(200);
  } finally { quiet.mockRestore(); select.mockRestore(); }
});
