import { afterAll, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { ExpirationAlertService } from "@/lib/services/expiration-alert-service";

const state = vi.hoisted(() => ({ close: async () => {}, send: vi.fn() }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client) };
});
vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: (_scope: unknown, run: (tx: typeof db) => unknown) => run(db),
}));
vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: { sendInventoryAlert: state.send },
}));
afterAll(() => state.close());

it("respeta días por empresa, sucursal y unicidad en corridas repetidas", async () => {
  const setup = `
    CREATE TABLE branches (id text, company_id text, name text, active boolean);
    CREATE TABLE users (id text, company_id text, branch_id text, role text);
    CREATE TABLE inventory_items (id text, company_id text, name text, unit text);
    CREATE TABLE inventory_batches (id text, branch_id text, item_id text, lot_number text,
      current_quantity numeric, expiration_date timestamp, status text);
    CREATE TABLE tenant_operating_config (company_id text, expiration_alert_days integer);
    CREATE TABLE inventory_expiration_alerts (id serial, company_id text, branch_id text,
      batch_id text, "window" text, notified_at timestamp, UNIQUE (batch_id, "window"));
    INSERT INTO branches VALUES ('a','x','A',true),('b','x','B',true),('c','y','C',true);
    INSERT INTO users SELECT id,company_id,id,'GERENTE' FROM branches;
    INSERT INTO inventory_items VALUES ('1','x','Pan','kg'), ('2','y','Pan','kg');
    INSERT INTO tenant_operating_config VALUES ('x',10),('y',1);
    INSERT INTO inventory_batches VALUES
      ('1','a','1','L1',1,'2027-01-11','AVAILABLE'),
      ('2','b','1','L2',1,'2027-01-09','AVAILABLE'),
      ('3','c','2','L3',1,'2027-01-04','AVAILABLE'),
      ('4','c','2','L4',1,'2027-01-03','AVAILABLE');
  `;
  for (const statement of setup.split(";").filter(part => part.trim())) await db.execute(sql.raw(statement));
  const run = () => ExpirationAlertService.processExpirationCutoffs(new Date("2027-01-01T00:00:00Z"));
  expect(await run()).toMatchObject({ batchesClassified: 3, notificationsSent: 3 });
  expect(await run()).toMatchObject({ alreadyNotified: 3, notificationsSent: 0 });
  expect(state.send.mock.calls.map(([{ userId, data }]) =>
    [userId, data.branchId, data.severity]).sort()).toEqual([
      ["a", "a", "BAJA"], ["b", "b", "BAJA"], ["c", "c", "MEDIA"],
    ]);
}, 60000);
