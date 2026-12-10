import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

const state = vi.hoisted(() => ({ db: undefined as unknown, enqueue: vi.fn() }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/notifications/notification-queue", () => ({ NotificationQueue: { enqueue: state.enqueue } }));
vi.mock("@/lib/services/smart-link-service", () => ({ SmartLinkService: {} }));
import { sendWorkflowReminders } from "@/lib/cron/workflow-reminders";

let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  const database = drizzle(client);
  state.db = { select: database.select.bind(database), update: database.update.bind(database),
    query: { workflowInstances: { findFirst: async () => null } } };
  await client.exec(`
    CREATE TYPE assignment_status AS ENUM ('PENDING','NOTIFIED','STARTED','COMPLETED','OVERDUE');
    CREATE TABLE workflow_assignments (id uuid DEFAULT gen_random_uuid(), instance_id uuid,
      schedule_id uuid, assigned_to text, assigned_by text, assignment_type text, status assignment_status,
      notified_at timestamp, started_at timestamp, completed_at timestamp, due_date timestamp,
      is_overdue boolean DEFAULT false, priority text, notes text, reminders_sent jsonb DEFAULT '[]',
      created_at timestamp, updated_at timestamp);
    INSERT INTO workflow_assignments (instance_id,assigned_to,status,due_date)
      SELECT gen_random_uuid(), status::text, status, '2026-12-10 12:30:00'
      FROM unnest(enum_range(NULL::assignment_status)) AS status;
  `);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
});
afterAll(async () => { vi.useRealTimers(); await client?.close(); });

it("queues active assignment states once and excludes completed or overdue work", async () => {
  expect(await sendWorkflowReminders()).toEqual({ success: true, remindersSent: 3, errors: 0, assignmentsChecked: 3 });
  expect(state.enqueue.mock.calls.map(([input]) => input.userId).sort()).toEqual(["NOTIFIED", "PENDING", "STARTED"]);
  const rows = await client.query<{ status: string; reminders_sent: unknown[] }>(
    "SELECT status,reminders_sent FROM workflow_assignments ORDER BY status");
  expect(rows.rows.map(row => [row.status, row.reminders_sent.length])).toEqual([
    ["PENDING", 1], ["NOTIFIED", 1], ["STARTED", 1], ["COMPLETED", 0], ["OVERDUE", 0],
  ]);
  expect(await sendWorkflowReminders()).toEqual({ success: true, remindersSent: 0, errors: 0, assignmentsChecked: 3 });
  expect(state.enqueue).toHaveBeenCalledTimes(3);
});
