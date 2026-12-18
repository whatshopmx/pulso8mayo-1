import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { asc, sql } from "drizzle-orm";
const state = vi.hoisted(() => ({ close: async () => {} }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const schema = await import("@/lib/db/schema");
  const client = new PGlite(); state.close = () => client.close();
  return { db: drizzle(client, { schema }) };
});
import { db } from "@/lib/db";
import { companies, branches, configChangeLogs } from "@/lib/db/schema";
import { ImssConfigService } from "@/lib/services/compliance/imss-config-service";
const companyA = "aaaaaaaa-0000-4000-8000-000000000001", companyB = "bbbbbbbb-0000-4000-8000-000000000001";
const first = "cccccccc-0000-4000-8000-000000000001", second = "cccccccc-0000-4000-8000-000000000002", foreign = "cccccccc-0000-4000-8000-000000000003";
const before = "A1234567890", after = "B1234567890", actor = "imss-atomicity-author";
beforeAll(async () => {
  for (const table of [companies, branches, configChangeLogs]) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const raw = column.getSQLType(), type = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(raw) ? raw : "text";
      let suffix = column.name === "id" ? " PRIMARY KEY DEFAULT gen_random_uuid()" : "";
      if (column.name === "performed_at") suffix = " DEFAULT clock_timestamp()";
      if (column.name === "active") suffix = " DEFAULT true";
      return `"${column.name}" ${type}${suffix}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(",")})`));
  }
}, 60_000);
afterAll(() => state.close());
beforeEach(async () => {
  await db.execute(sql`DROP TRIGGER IF EXISTS reject_imss_audit ON config_change_logs`);
  await db.execute(sql`DROP TRIGGER IF EXISTS reject_second_branch ON branches`);
  await db.execute(sql`TRUNCATE branches, companies, config_change_logs`);
  await db.execute(sql`INSERT INTO companies(id,name) VALUES (${companyA},'A'),(${companyB},'B')`);
  await db.execute(sql`INSERT INTO branches(id,company_id,name,imss_registro_patronal) VALUES (${first},${companyA},'Primera',${before}),(${second},${companyA},'Segunda',NULL),(${foreign},${companyB},'Ajena',NULL)`);
});
const values = async () => (await db.select({ id: branches.id, value: branches.imssRegistroPatronal }).from(branches).orderBy(asc(branches.id)));
const logs = () => db.select().from(configChangeLogs).orderBy(asc(configChangeLogs.performedAt));
const reason = "Actualización de registro en fixture de atomicidad";
const write = (companyId: string, actorId: string, input: Omit<Parameters<typeof ImssConfigService.updateConfig>[2], "reason">, scope?: string) =>
  ImssConfigService.updateConfig(companyId, actorId, { ...input, ...{ reason: `  ${reason}  ` } }, scope);
const input = { branchUpdates: [{ branchId: first, imssRegistroPatronal: after }, { branchId: second, imssRegistroPatronal: after }] };
it("records actor, subject and before/after for a multi-branch change; repeats create no events", async () => {
  expect(await write(companyA, actor, input)).toEqual({ updated: 2, branches: [first, second] });
  const entries = await logs(); expect(entries).toHaveLength(2);
  expect(entries.every(entry => entry.reason === reason)).toBe(true);
  expect(entries).toContainEqual(expect.objectContaining({ companyId: companyA, userId: actor, fieldName: "branches.imssRegistroPatronal", oldValue: { branchId: first, branchName: "Primera", registroPatronal: before }, newValue: { branchId: first, branchName: "Primera", registroPatronal: after } }));
  expect(await write(companyA, actor, input)).toEqual({ updated: 0, branches: [] });
  expect(await logs()).toHaveLength(2); expect((await values())[2].value).toBeNull();
});
it("rolls back every branch when history insert fails, then permits exactly one retry", async () => {
  await db.execute(sql`CREATE OR REPLACE FUNCTION reject_imss_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic IMSS history failure'; END $$`);
  await db.execute(sql`CREATE TRIGGER reject_imss_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION reject_imss_audit()`);
  await expect(write(companyA, actor, input)).rejects.toThrow();
  expect(await values()).toEqual([{ id: first, value: before }, { id: second, value: null }, { id: foreign, value: null }]);
  expect(await logs()).toEqual([]);
  await db.execute(sql`DROP TRIGGER reject_imss_audit ON config_change_logs`);
  await write(companyA, actor, input); expect(await logs()).toHaveLength(2);
});
it("rolls back both branches and all events when a later branch write fails", async () => {
  await db.execute(sql.raw(`CREATE OR REPLACE FUNCTION reject_second_branch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${second}' THEN RAISE EXCEPTION 'synthetic second branch failure'; END IF; RETURN NEW; END $$`));
  await db.execute(sql`CREATE TRIGGER reject_second_branch BEFORE UPDATE ON branches FOR EACH ROW EXECUTE FUNCTION reject_second_branch()`);
  await expect(write(companyA, actor, input)).rejects.toThrow();
  expect((await values()).map(row => row.value)).toEqual([before, null, null]); expect(await logs()).toEqual([]);
});
it("keeps a chain of before/after values for queued updates rather than reusing stale reads", async () => {
  await Promise.all([after, "C1234567890"].map(value => write(companyA, actor, { branchUpdates: [{ branchId: first, imssRegistroPatronal: value }] })));
  const entries = await logs(); expect(entries).toHaveLength(2);
  expect(entries[0].oldValue).toMatchObject({ registroPatronal: before });
  expect(entries[1].oldValue).toEqual(entries[0].newValue);
  expect(entries[1].newValue).toMatchObject({ registroPatronal: (await values())[0].value });
});
it("rejects a mixed foreign-company set and an out-of-scope branch without partial writes", async () => {
  await expect(write(companyA, actor, { branchUpdates: [...input.branchUpdates, { branchId: foreign, imssRegistroPatronal: after }] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(write(companyA, actor, input, first)).rejects.toMatchObject({ statusCode: 403 });
  expect((await values()).map(row => row.value)).toEqual([before, null, null]); expect(await logs()).toEqual([]);
});
it("validates all values before changing any branch; duplicate targets use the last submitted value", async () => {
  await expect(write(companyA, actor, { branchUpdates: [input.branchUpdates[0], { branchId: second, imssRegistroPatronal: "invalid" }] })).rejects.toMatchObject({ statusCode: 400 });
  expect((await values())[0].value).toBe(before);
  expect(await write(companyA, actor, { branchUpdates: [{ branchId: first, imssRegistroPatronal: after }, { branchId: first, imssRegistroPatronal: null }] })).toEqual({ updated: 1, branches: [first] });
  expect((await values())[0].value).toBeNull(); expect(await logs()).toHaveLength(1);
});
it("keeps shorthand scoped and rejects ambiguous shorthand", async () => {
  await expect(write(companyA, actor, { imssRegistroPatronal: after })).rejects.toMatchObject({ statusCode: 400 });
  expect(await write(companyA, actor, { imssRegistroPatronal: after }, first)).toEqual({ updated: 1, branches: [first] });
  expect((await values())[1].value).toBeNull(); expect(await logs()).toHaveLength(1);
});
it.each([undefined, null, 3, {}, "", "   ", "abc", "a".repeat(1001)])("rejects invalid reason %# before any business change", async invalidReason => {
  const previous = await values();
  await expect(ImssConfigService.updateConfig(companyA, actor, { ...input, reason: invalidReason } as unknown as Parameters<typeof ImssConfigService.updateConfig>[2])).rejects.toMatchObject({ name: "ZodError" });
  expect(await values()).toEqual(previous); expect(await logs()).toEqual([]);
});
it.each(["abcd", "🧾".repeat(4), "a".repeat(1000), "🧾".repeat(1000)])("persists trimmed Unicode reason at the accepted boundaries %#", async supplied => {
  await ImssConfigService.updateConfig(companyA, actor, { ...input, ...{ reason: `  ${supplied}  ` } });
  const entries = await logs(); expect(entries).toHaveLength(2);
  expect(entries.every(entry => entry.reason === supplied)).toBe(true);
});
it("requires a valid reason even for a no-op, without adding events", async () => {
  await expect(ImssConfigService.updateConfig(companyA, actor, { branchUpdates: [{ branchId: first, imssRegistroPatronal: before }], ...{ reason: " " } })).rejects.toMatchObject({ name: "ZodError" });
  expect((await values())[0].value).toBe(before); expect(await logs()).toEqual([]);
});
it("writes uppercase UUID targets without clearing the requested registration and replays as a no-op", async () => {
  const data = { branchUpdates: [{ branchId: first.toUpperCase(), imssRegistroPatronal: after }] };
  expect(await write(companyA, actor, data)).toEqual({ updated: 1, branches: [first] });
  expect((await values())[0].value).toBe(after);
  expect(await logs()).toEqual([expect.objectContaining({ userId: actor, reason,
    oldValue: { branchId: first, branchName: "Primera", registroPatronal: before },
    newValue: { branchId: first, branchName: "Primera", registroPatronal: after } })]);
  expect(await write(companyA, actor, data)).toEqual({ updated: 0, branches: [] });
  expect(await logs()).toHaveLength(1);
});
it("deduplicates mixed-case UUIDs with the last value winning", async () => {
  expect(await write(companyA, actor, { branchUpdates: [
    { branchId: first, imssRegistroPatronal: after },
    { branchId: first.toUpperCase(), imssRegistroPatronal: "C1234567890" },
  ] })).toEqual({ updated: 1, branches: [first] });
  expect((await values())[0].value).toBe("C1234567890");expect(await logs()).toHaveLength(1);
});
it("matches UUID case in both branch scope and shorthand", async () => {
  expect(await write(companyA, actor, { branchUpdates: [{ branchId: first.toUpperCase(), imssRegistroPatronal: after }] }, first.toUpperCase()))
    .toEqual({ updated: 1, branches: [first] });
  expect((await values())[0].value).toBe(after);
  expect(await write(companyA, actor, { imssRegistroPatronal: "C1234567890" }, first.toUpperCase())).toEqual({ updated: 1, branches: [first] });
  expect((await values())[0].value).toBe("C1234567890");expect(await logs()).toHaveLength(2);
});
it("keeps foreign-company and out-of-scope uppercase targets atomic", async () => {
  await expect(write(companyA, actor, { branchUpdates: [
    { branchId: first.toUpperCase(), imssRegistroPatronal: after },
    { branchId: foreign.toUpperCase(), imssRegistroPatronal: after },
  ] })).rejects.toMatchObject({ statusCode: 400 });
  await expect(write(companyA, actor, { branchUpdates: [{ branchId: second.toUpperCase(), imssRegistroPatronal: after }] }, first.toUpperCase())).rejects.toMatchObject({ statusCode: 403 });
  expect((await values()).map(row => row.value)).toEqual([before, null, null]);expect(await logs()).toEqual([]);
});
it.each([first.replaceAll("-", ""), `{${first}}`, ` ${first} `])("rejects unsupported UUID representation %# before changing any target", async branchId => {
  await expect(write(companyA, actor, { branchUpdates: [input.branchUpdates[1], { branchId, imssRegistroPatronal: after }] }))
    .rejects.toMatchObject({ name: "ZodError" });
  expect((await values()).map(row => row.value)).toEqual([before, null, null]);expect(await logs()).toEqual([]);
});
