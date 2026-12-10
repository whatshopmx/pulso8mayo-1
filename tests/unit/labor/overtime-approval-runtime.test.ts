import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";
import { branches, shiftApprovals, shiftSessions } from "@/lib/db/schema";

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: async () => ({ tenantId: "00000000-0000-4000-8000-000000000001", user: { id: "reviewer", role: "OWNER", branchId: null } }),
  assertFunctionalPermission: vi.fn(),
}));
import { POST } from "@/app/api/overtime/requests/[id]/approve/route";

const company = "00000000-0000-4000-8000-000000000001";
const branch = "00000000-0000-4000-8000-000000000002";
const otherCompany = "00000000-0000-4000-8000-000000000003";
const otherBranch = "00000000-0000-4000-8000-000000000004";
const requestId = "10000000-0000-4000-8000-000000000001";
const otherRequest = "10000000-0000-4000-8000-000000000002";
let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  state.db = drizzle(client, { schema: { branches, shiftApprovals, shiftSessions } });
  await client.exec(`
    CREATE TABLE branches (id uuid PRIMARY KEY, company_id uuid);
    CREATE TABLE shift_sessions (id uuid PRIMARY KEY, user_id text, branch_id uuid, started_at timestamp, overtime_minutes integer);
    CREATE TABLE shift_approvals (id uuid PRIMARY KEY, company_id uuid, branch_id uuid, approval_type text,
      requested_by text, requested_for text, shift_session_id uuid, planned_shift_id uuid, title text, description text, reason text,
      start_time timestamp, end_time timestamp, duration_minutes integer, overtime_minutes integer, extra_data jsonb,
      status text, approved_by text, approved_at timestamp, rejection_reason text, notified_at timestamp, reminder_sent boolean,
      created_at timestamp DEFAULT now(), updated_at timestamp DEFAULT now());
    INSERT INTO branches VALUES ('${branch}', '${company}'), ('${otherBranch}', '${otherCompany}');
  `);
});
beforeEach(async () => {
  await client.exec(`TRUNCATE shift_sessions, shift_approvals;
    INSERT INTO shift_sessions VALUES ('${requestId}', 'employee', '${branch}', '2026-12-10 08:00', 10),
      ('${otherRequest}', 'employee', '${otherBranch}', '2026-12-10 09:00', 20);
    INSERT INTO shift_approvals (id,company_id,branch_id,requested_for,start_time,overtime_minutes,status) VALUES
      ('${requestId}', '${company}', '${branch}', 'employee', '2026-12-10 08:00', 30, 'PENDING'),
      ('${otherRequest}', '${otherCompany}', '${otherBranch}', 'employee', '2026-12-10 09:00', 60, 'PENDING');`);
});
afterAll(async () => { await client?.close(); });
const approve = (id: string) => POST(new NextRequest(`http://localhost/api/overtime/requests/${id}/approve`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ comment: "Autorizado" }),
}), { params: Promise.resolve({ id }) });

describe("overtime approval with real session SQL", () => {
  it("adds approved minutes once to the own branch session and leaves the other company intact", async () => {
    expect((await approve(requestId)).status).toBe(200);
    expect((await client.query<{ overtime_minutes: number }>(`SELECT overtime_minutes FROM shift_sessions WHERE id='${requestId}'`)).rows[0].overtime_minutes).toBe(40);
    expect((await client.query<{ overtime_minutes: number }>(`SELECT overtime_minutes FROM shift_sessions WHERE id='${otherRequest}'`)).rows[0].overtime_minutes).toBe(20);
    expect((await approve(requestId)).status).toBe(404);
    expect((await client.query<{ overtime_minutes: number }>(`SELECT overtime_minutes FROM shift_sessions WHERE id='${requestId}'`)).rows[0].overtime_minutes).toBe(40);
  });

  it("rejects another company's known request without approving it", async () => {
    expect((await approve(otherRequest)).status).toBe(404);
    expect((await client.query<{ status: string }>(`SELECT status FROM shift_approvals WHERE id='${otherRequest}'`)).rows[0].status).toBe("PENDING");
  });

  it("rolls back approval if session synchronization fails", async () => {
    await client.exec("ALTER TABLE shift_sessions ADD CONSTRAINT test_minutes CHECK (overtime_minutes < 40)");
    try {
      expect((await approve(requestId)).status).toBe(500);
      expect((await client.query<{ status: string }>(`SELECT status FROM shift_approvals WHERE id='${requestId}'`)).rows[0].status).toBe("PENDING");
      expect((await client.query<{ overtime_minutes: number }>(`SELECT overtime_minutes FROM shift_sessions WHERE id='${requestId}'`)).rows[0].overtime_minutes).toBe(10);
    } finally { await client.exec("ALTER TABLE shift_sessions DROP CONSTRAINT test_minutes"); }
  });
});
