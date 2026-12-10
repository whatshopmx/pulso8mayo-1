import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";
import { branches, breakLogs, shiftSessions } from "@/lib/db/schema";

const state = vi.hoisted(() => ({ db: undefined as unknown, userId: "employee-a", role: "OWNER" }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/tenant-context", () => ({
  requireTenant: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
  requireAuth: async () => ({ user: { id: state.userId, role: state.role, branchId: "00000000-0000-4000-8000-000000000002" } }),
}));
import { GET, POST, PUT } from "@/app/api/breaks/route";

const company = "00000000-0000-4000-8000-000000000001";
const branch = "00000000-0000-4000-8000-000000000002";
const otherCompany = "00000000-0000-4000-8000-000000000003";
const otherBranch = "00000000-0000-4000-8000-000000000004";
const ownSession = "10000000-0000-4000-8000-000000000001";
const foreignSession = "10000000-0000-4000-8000-000000000002";
const ownBreak = "20000000-0000-4000-8000-000000000001";
const foreignBreak = "20000000-0000-4000-8000-000000000002";
let client: PGlite;

beforeAll(async () => {
  client = new PGlite();
  state.db = drizzle(client, { schema: { branches, breakLogs, shiftSessions } });
  await client.exec(`
    CREATE TABLE branches (id uuid PRIMARY KEY, company_id uuid);
    CREATE TABLE shift_sessions (id uuid PRIMARY KEY, user_id text, branch_id uuid, status text, total_break_minutes integer DEFAULT 0);
    CREATE TABLE break_logs (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, session_id uuid, start_time timestamp DEFAULT now(),
      end_time timestamp, duration_minutes integer, type text DEFAULT 'STANDARD', is_compliant boolean DEFAULT true,
      compliance_notes text, reminded_at timestamp);
    INSERT INTO branches VALUES ('${branch}', '${company}'), ('${otherBranch}', '${otherCompany}');
    INSERT INTO shift_sessions (id,user_id,branch_id,status) VALUES
      ('${ownSession}', 'employee-a', '${branch}', 'ACTIVE'), ('${foreignSession}', 'employee-b', '${otherBranch}', 'ACTIVE');
  `);
});
beforeEach(async () => {
  state.userId = "employee-a";
  state.role = "OWNER";
  await client.exec(`TRUNCATE break_logs;
    UPDATE shift_sessions SET total_break_minutes=0;
    INSERT INTO break_logs (id,session_id,start_time) VALUES
      ('${ownBreak}', '${ownSession}', '2026-12-10 08:00'), ('${foreignBreak}', '${foreignSession}', '2026-12-10 08:00');`);
});
afterAll(async () => { await client?.close(); });
const request = (method: string, body: object) => new NextRequest("http://localhost/api/breaks", {
  method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});

describe("break sessions scoped through their branch company", () => {
  it("reads own breaks and hides a known foreign session", async () => {
    const own = await GET(new NextRequest(`http://localhost/api/breaks?sessionId=${ownSession}`));
    expect(own.status).toBe(200);
    expect((await own.json()).data.map((row: { id: string }) => row.id)).toEqual([ownBreak]);
    expect((await GET(new NextRequest(`http://localhost/api/breaks?sessionId=${foreignSession}`))).status).toBe(404);
  });

  it("creates an own break and rejects a foreign session without writing", async () => {
    expect((await POST(request("POST", { sessionId: ownSession, type: "REST" }))).status).toBe(200);
    expect((await POST(request("POST", { sessionId: foreignSession, type: "REST" }))).status).toBe(404);
    const count = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM break_logs WHERE session_id='${foreignSession}'`);
    expect(count.rows[0].n).toBe(1);
  });

  it("finishes an own break and synchronizes the session total atomically", async () => {
    expect((await PUT(request("PUT", { id: ownBreak, endTime: "2026-12-10T08:30:00.000Z" }))).status).toBe(200);
    const rows = await client.query<{ total_break_minutes: number }>(`SELECT total_break_minutes FROM shift_sessions WHERE id='${ownSession}'`);
    expect(rows.rows[0].total_break_minutes).toBe(30);
    expect((await PUT(request("PUT", { id: foreignBreak, endTime: "2026-12-10T08:30:00.000Z" }))).status).toBe(404);
    const foreign = await client.query<{ end_time: unknown }>(`SELECT end_time FROM break_logs WHERE id='${foreignBreak}'`);
    expect(foreign.rows[0].end_time).toBeNull();
  });

  it("does not allow an employee to operate a colleague's session", async () => {
    state.role = "EMPLEADO";
    state.userId = "colleague";
    expect((await POST(request("POST", { sessionId: ownSession }))).status).toBe(403);
  });
});
