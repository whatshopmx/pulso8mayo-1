import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

const state = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
import { calculatePropinasDistribution } from "@/lib/services/propinas-service";

const company = "00000000-0000-4000-8000-000000000001";
const branch = "00000000-0000-4000-8000-000000000002";
const otherCompany = "00000000-0000-4000-8000-000000000003";
const otherBranch = "00000000-0000-4000-8000-000000000004";
let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  state.db = drizzle(client);
  await client.exec(`
    CREATE TABLE branches (id uuid PRIMARY KEY, company_id uuid);
    CREATE TABLE users (id text PRIMARY KEY, company_id uuid, branch_id uuid, name text, role text, deleted_at timestamp);
    CREATE TABLE shift_sessions (id uuid DEFAULT gen_random_uuid(), user_id text, branch_id uuid,
      started_at timestamp, ended_at timestamp, total_break_minutes integer);
    CREATE TABLE propinas (id uuid DEFAULT gen_random_uuid() PRIMARY KEY, company_id uuid, branch_id uuid,
      business_date date, shift text, total_pool_cents integer, distributed_cents integer, status text,
      registered_by text, created_at timestamp DEFAULT now(), updated_at timestamp DEFAULT now());
    CREATE TABLE propina_asignaciones (id uuid DEFAULT gen_random_uuid(), propina_id uuid, user_id text,
      hours_worked numeric, points numeric, assigned_amount_cents integer, paid_at timestamp, created_at timestamp DEFAULT now());
    INSERT INTO branches VALUES ('${branch}', '${company}'), ('${otherBranch}', '${otherCompany}');
    INSERT INTO users (id,company_id,branch_id,name,role) VALUES
      ('a', '${company}', '${branch}', 'Ana', 'EMPLEADO'), ('b', '${company}', '${branch}', 'Bea', 'EMPLEADO'),
      ('manager', '${company}', '${branch}', 'Gerente', 'GERENTE'),
      ('foreign', '${otherCompany}', '${otherBranch}', 'Otra empresa', 'EMPLEADO');
    INSERT INTO shift_sessions (user_id,branch_id,started_at,ended_at,total_break_minutes) VALUES
      ('a', '${branch}', '2026-12-10 14:00', '2026-12-10 23:00', 60),
      ('b', '${branch}', '2026-12-10 14:00', '2026-12-10 18:00', 0),
      ('manager', '${branch}', '2026-12-10 08:00', '2026-12-10 23:00', 0),
      ('foreign', '${otherBranch}', '2026-12-10 08:00', '2026-12-10 23:00', 0);
  `);
});
afterAll(async () => { await client?.close(); });
const input = { companyId: company, branchId: branch, businessDate: "2026-12-10", shift: "COMPLETO" as const,
  totalPoolCents: 10001, registeredBy: "manager" };

describe("tip distribution from canonical shift sessions", () => {
  it("persists 8h/4h staff allocations and conserves all cents without managers or foreign staff", async () => {
    const result = await calculatePropinasDistribution(input);
    expect(result.totalDistributedCents).toBe(10001);
    expect(result.staffCount).toBe(2);
    const rows = await client.query<{ user_id: string; hours_worked: string; assigned_amount_cents: number }>(
      "SELECT user_id,hours_worked,assigned_amount_cents FROM propina_asignaciones ORDER BY user_id");
    expect(rows.rows).toEqual([
      { user_id: "a", hours_worked: "8", assigned_amount_cents: 6667 },
      { user_id: "b", hours_worked: "4", assigned_amount_cents: 3334 },
    ]);
    expect((await client.query<{ n: number }>("SELECT count(*)::int AS n FROM propinas")).rows[0].n).toBe(1);
  });

  it("rejects the same shift without duplicating persisted allocations", async () => {
    // A separate shift makes this case independent of the first test.
    const repeated = { ...input, shift: "MATUTINO" as const };
    await calculatePropinasDistribution(repeated);
    await expect(calculatePropinasDistribution(repeated)).rejects.toThrow("Ya existe una distribución");
    expect((await client.query<{ n: number }>("SELECT count(*)::int AS n FROM propinas WHERE shift='MATUTINO'")).rows[0].n).toBe(1);
  });
});
