import { afterAll, beforeAll, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { getTableConfig } from "drizzle-orm/pg-core";
import { configChangeLogs } from "@/lib/db/schema";
import { configChangeReasonSchema } from "@/lib/company/config-change-reason";
const database = new PGlite();
const migration = readFileSync("drizzle/0228_operating_config_audit_reason.sql", "utf8");
const candidate = readFileSync("drizzle/0202_config_change_log_reason.sql", "utf8");
const rollback = readFileSync("drizzle/rollback/0228_operating_config_audit_reason.sql", "utf8");
beforeAll(async () => {
  await database.exec("CREATE TABLE config_change_logs (id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, field_name text, old_value jsonb, new_value jsonb)");
  await database.query("INSERT INTO config_change_logs (field_name, old_value, new_value) VALUES ('managerAuthLimitCents', '100000', '250000')");
  await database.exec(migration);
}, 60_000);
afterAll(() => database.close());
it("preserves old fields and NULL reason across repeated migration", async () => {
  await database.exec(migration);
  expect((await database.query("SELECT * FROM config_change_logs WHERE id=1")).rows).toEqual([
    { id: 1, field_name: "managerAuthLimitCents", old_value: 100000, new_value: 250000, reason: null },
  ]);
  expect(getTableConfig(configChangeLogs).columns.find(column => column.name === "reason")?.notNull).toBe(false);
});
it.each(["", "   ", "abc", " abcd", "abcd\t", "a".repeat(1001), "😀😀"])("rejects invalid stored reason %j", async reason => {
  await expect(database.query("INSERT INTO config_change_logs (reason) VALUES ($1)", [reason])).rejects.toMatchObject({ code: "23514" });
});
it.each([null, "Ajuste por revisión", "😀😀😀😀", "a".repeat(1000)])("accepts legacy NULL or valid stored reason", async reason => {
  expect((await database.query("INSERT INTO config_change_logs (reason) VALUES ($1) RETURNING reason", [reason])).rows).toEqual([{ reason }]);
});
it.each([undefined, null, 12, "", "   ", "abc", "😀😀", "a".repeat(1001)])("rejects absent or invalid API reason", reason => {
  expect(configChangeReasonSchema.safeParse(reason).success).toBe(false);
});
it("normalizes explicit operator text without supplying a reason", () => {
  expect(configChangeReasonSchema.parse("  Revisión del límite  ")).toBe("Revisión del límite");
  expect(configChangeReasonSchema.parse("😀😀😀😀")).toBe("😀😀😀😀");
});

it("supports the legacy candidate and protects audit evidence on rollback", async () => {
  await database.exec("BEGIN");
  try {
    await database.exec("UPDATE config_change_logs SET reason = NULL");
    await database.exec(rollback);
    await database.exec(candidate);
    await database.exec(migration);
    await database.exec("INSERT INTO config_change_logs (field_name, reason) VALUES ('expirationAlertDays', 'Reducir desperdicio')");
    await expect(database.exec(rollback)).rejects.toThrow("Cannot remove recorded");
  } finally {
    await database.exec("ROLLBACK");
  }
});
