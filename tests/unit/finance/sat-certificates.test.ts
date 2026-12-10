import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ db: undefined as unknown, failAggregate: false, role: "OWNER" }));
const company = "00000000-0000-4000-8000-000000000001";
const branch = "00000000-0000-4000-8000-000000000002";
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/auth", () => ({ auth: { api: {
  getSession: async () => ({ user: { id: "actor", role: state.role, branchId: "00000000-0000-4000-8000-000000000002" } }),
} } }));
vi.mock("@/lib/tenant-context", () => ({
  requireTenant: async () => ({ id: "00000000-0000-4000-8000-000000000001", branchId: "00000000-0000-4000-8000-000000000002" }),
}));
vi.mock("@/lib/branch-scope", () => ({ enforceBranchScope: (_role: string, _own: string, requested: string) => requested }));
import { POST } from "@/app/api/sat/certificates/route";

let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  const sqlDb = drizzle(client);
  state.db = {
    select: (...args: Parameters<typeof sqlDb.select>) => {
      if (state.failAggregate) throw new Error("Annual payroll query unavailable");
      return sqlDb.select(...args);
    },
    // Auth and employee metadata are separate boundaries. The annual aggregate
    // below uses real schema exports and actual PostgreSQL SQL, not canned sums.
    query: {
      users: { findFirst: async () => ({ id: "employee-a", name: "Maya", companyId: company, branchId: branch }) },
      employeeProfiles: { findFirst: async () => ({ rfc: "MAYA900101AAA", curp: "MAYA900101MDFXXX01", employeeNumber: "E-1" }) },
      companies: { findFirst: async () => ({ name: "Empresa A", taxId: "AAA010101AAA" }) },
    },
  };
  await client.exec(`
    CREATE TABLE payroll_runs (id uuid PRIMARY KEY, company_id uuid, period_start date, period_end date);
    CREATE TABLE payroll_payslips (id uuid DEFAULT gen_random_uuid(), run_id uuid, user_id text,
      total_percepciones_cents integer, isr_retenido_cents integer, net_pay_cents integer);
  `);
});
beforeEach(async () => {
  state.failAggregate = false;
  state.role = "OWNER";
  await client.exec(`
    TRUNCATE payroll_runs, payroll_payslips;
    INSERT INTO payroll_runs VALUES
      ('10000000-0000-4000-8000-000000000001', '${company}', '2026-01-01', '2026-01-15'),
      ('10000000-0000-4000-8000-000000000002', '${company}', '2026-12-16', '2026-12-31'),
      ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000003', '2026-01-01', '2026-01-15'),
      ('10000000-0000-4000-8000-000000000004', '${company}', '2025-12-16', '2025-12-31');
    INSERT INTO payroll_payslips (run_id, user_id, total_percepciones_cents, isr_retenido_cents, net_pay_cents) VALUES
      ('10000000-0000-4000-8000-000000000001', 'employee-a', 100000, 10000, 90000),
      ('10000000-0000-4000-8000-000000000002', 'employee-a', 250000, 25000, 225000),
      ('10000000-0000-4000-8000-000000000001', 'another-employee', 500000, 50000, 450000),
      ('10000000-0000-4000-8000-000000000003', 'employee-a', 900000, 90000, 810000),
      ('10000000-0000-4000-8000-000000000004', 'employee-a', 123400, 12340, 111060);
  `);
});
afterAll(async () => { await client?.close(); });

const request = () => new NextRequest("http://localhost/api/sat/certificates", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: "employee-a", year: 2026 }),
});

describe("salary certificate annual amounts", () => {
  it("uses canonical payslip cents filtered by employee, company and civil year", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    const pdf = Buffer.from(await response.arrayBuffer()).toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf).toContain("$3,500.00");
    expect(pdf).toContain("$350.00");
    expect(pdf).toContain("$3,150.00");
  });

  it("distinguishes an empty year from a failed payroll query", async () => {
    await client.exec("TRUNCATE payroll_payslips");
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).toString("latin1")).toContain("$0.00");
  });

  it("returns an error rather than issuing a zero-income PDF when the query fails", async () => {
    state.failAggregate = true;
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
  });

  it("denies employees before reading annual amounts", async () => {
    state.role = "EMPLEADO";
    const response = await POST(request());
    expect(response.status).toBe(403);
  });
});
