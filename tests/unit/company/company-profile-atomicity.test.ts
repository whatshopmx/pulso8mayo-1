import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { eq, sql } from "drizzle-orm";
const state = vi.hoisted(() => ({ close: async () => {} }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@/lib/db/schema");
  const client = new PGlite(); state.close = () => client.close();
  return { db: drizzle(client, { schema }) };
});
import { db } from "@/lib/db";
import { companies, configChangeLogs } from "@/lib/db/schema";
import { CompanyService } from "@/lib/services/company-service";
const companyId = "aaaaaaaa-0000-4000-8000-000000000001";
const otherId = "bbbbbbbb-0000-4000-8000-000000000001";
const actorId = "owner-a";
const save = (data = { name: "Grupo Nuevo", taxId: "RFC-NUEVO" }, reason: unknown = "Revisión de datos generales") =>
  CompanyService.updateProfileWithAudit(companyId, data, { actorId, reason: reason as string });
beforeAll(async () => {
  for (const table of [companies, configChangeLogs]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const raw = column.getSQLType();
      const type = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw) ? raw : "text";
      return `"${column.name}" ${type}${column.name === "id" ? " PRIMARY KEY DEFAULT gen_random_uuid()" : ""}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(",")})`));
  }
}, 60_000);
afterAll(() => state.close());
beforeEach(async () => {
  await db.execute(sql`DROP TRIGGER IF EXISTS reject_profile_audit ON config_change_logs`);
  await db.execute(sql`TRUNCATE companies, config_change_logs`);
  await db.execute(sql`INSERT INTO companies (id,name,tax_id) VALUES (${companyId},'Grupo A','RFC-A'), (${otherId},'Grupo B','RFC-B')`);
});
const read = async () => ({ company: (await db.select().from(companies).where(eq(companies.id,companyId)))[0],
  logs: await db.select().from(configChangeLogs) });
it("stores only actual name/RFC changes with actor, canonical reason and insertion time", async () => {
  const started = Date.now(); await save(undefined, "  Revisión de datos generales  ");
  const { company, logs } = await read(); expect(company).toMatchObject({ name:"Grupo Nuevo", taxId:"RFC-NUEVO" });
  expect(logs).toHaveLength(2);
  expect(logs).toEqual(expect.arrayContaining([
    expect.objectContaining({ companyId,userId:actorId,fieldName:"company.name",oldValue:"Grupo A",newValue:"Grupo Nuevo",reason:"Revisión de datos generales" }),
    expect.objectContaining({ companyId,userId:actorId,fieldName:"company.taxId",oldValue:"RFC-A",newValue:"RFC-NUEVO" }),
  ]));
  expect(logs.every(row => row.performedAt.getTime() >= started - 1000)).toBe(true);
  await save(); expect((await read()).logs).toHaveLength(2);
  expect((await db.select().from(companies).where(eq(companies.id,otherId)))[0].name).toBe("Grupo B");
});
it.each([undefined,null,"", "   ", "abc", "x".repeat(1001)])("rejects invalid reason %s without mutations", async reason => {
  await expect(CompanyService.updateProfileWithAudit(companyId,{ name:"Cambio" },{ actorId,reason:reason as string })).rejects.toThrow();
  expect((await read()).company.name).toBe("Grupo A"); expect((await read()).logs).toEqual([]);
});
it("rejects absent actor and missing company without audit records", async () => {
  await expect(CompanyService.updateProfileWithAudit(companyId,{ name:"Cambio" },{actorId:"",reason:"Motivo válido"})).rejects.toThrow();
  await expect(CompanyService.updateProfileWithAudit("cccccccc-0000-4000-8000-000000000001",{ name:"Cambio" },{actorId,reason:"Motivo válido"})).rejects.toThrow();
  expect((await read()).logs).toEqual([]);
});
it("rolls back the company when the audit insert fails and permits retry", async () => {
  await db.execute(sql`CREATE OR REPLACE FUNCTION reject_profile_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic profile audit failure'; END $$`);
  await db.execute(sql`CREATE TRIGGER reject_profile_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_profile_audit()`);
  await expect(save()).rejects.toThrow();
  expect((await read()).company).toMatchObject({ name:"Grupo A",taxId:"RFC-A" }); expect((await read()).logs).toEqual([]);
  await db.execute(sql`DROP TRIGGER reject_profile_audit ON config_change_logs`);
  await save(); expect((await read()).logs).toHaveLength(2);
});
it("serializes changes into a before/after chain and preserves unrelated fields", async () => {
  await Promise.all([save({name:"Primero",taxId:"RFC-A"}), save({name:"Segundo",taxId:"RFC-A"})]);
  const { company,logs } = await read(); const names=logs.filter(row=>row.fieldName==="company.name");
  expect(names).toHaveLength(2); const first=names.find(row=>row.oldValue==="Grupo A")!;
  const second=names.find(row=>row.oldValue===first.newValue)!;
  expect(second.newValue).toBe(company.name); expect(second.performedAt.getTime()).toBeGreaterThanOrEqual(first.performedAt.getTime());
  expect(company.taxId).toBe("RFC-A");
});
