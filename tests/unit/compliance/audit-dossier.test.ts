import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({ db: undefined as unknown, role: "OWNER" }));
type Handler = (req: NextRequest, context: {
  auth: { tenantId: string; branchId: null; user: { role: string } };
}) => Promise<Response>;
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth: (handler: Handler) => (req: NextRequest) => handler(req, {
    auth: { tenantId: "00000000-0000-4000-8000-000000000001", branchId: null, user: { role: state.role } },
  }),
}));
vi.mock("@/lib/branch-scope", () => ({
  enforceBranchScope: (_role: string, _own: string, requested: string) => requested,
  assertBranchOfCompany: vi.fn(),
}));
vi.mock("@/lib/services/ComplianceReportService", () => ({
  complianceReportService: {
    generateNOM251Report: async () => ({ summary: { completedInspections: 1, totalInspections: 1, complianceRate: 100 },
      temperatureSummary: { compliantReadings: 1, totalReadings: 1, complianceRate: 100 } }),
    generateNOM035Report: async () => ({ summary: { completedSurveys: 0, totalSurveys: 0, averageScore: null }, recommendations: [] }),
  },
}));

import { GET } from "@/app/api/compliance/audit-dossier/route";

const company = "00000000-0000-4000-8000-000000000001";
const branch = "00000000-0000-4000-8000-000000000002";
const otherCompany = "00000000-0000-4000-8000-000000000003";
const otherBranch = "00000000-0000-4000-8000-000000000004";
let client: PGlite;

beforeAll(async () => {
  client = new PGlite();
  state.db = drizzle(client);
  // Only projected columns are required. Real route SQL executes against the
  // canonical table names; auth/report providers are separate boundaries.
  await client.exec(`
    CREATE TABLE companies (id uuid PRIMARY KEY, name text, tax_id text);
    CREATE TABLE branches (id uuid PRIMARY KEY, company_id uuid, name text, address text);
    CREATE TABLE users (id text PRIMARY KEY, company_id uuid, branch_id uuid, deleted_at timestamp);
    CREATE TABLE employee_profiles (user_id text PRIMARY KEY, nss text, rfc text, curp text);
    CREATE TABLE civil_protection_drills (id uuid, company_id uuid, branch_id uuid);
    CREATE TABLE extinguisher_inspections (id uuid, company_id uuid, branch_id uuid, general_status text);
    CREATE TABLE exit_checklist_items (id uuid, company_id uuid, branch_id uuid, is_clear boolean);
    INSERT INTO companies VALUES ('${company}', 'Empresa A', 'AAA010101AAA');
    INSERT INTO branches VALUES ('${branch}', '${company}', 'Sucursal A', 'Domicilio A');
    INSERT INTO users VALUES ('own', '${company}', '${branch}', NULL),
      ('other-branch', '${company}', '${otherBranch}', NULL), ('other-company', '${otherCompany}', '${branch}', NULL);
    INSERT INTO employee_profiles VALUES ('own', 'NSS', 'RFC', 'CURP'), ('other-branch', 'NSS', 'RFC', 'CURP'),
      ('other-company', 'NSS', 'RFC', 'CURP');
    INSERT INTO civil_protection_drills VALUES (gen_random_uuid(), '${company}', '${branch}'),
      (gen_random_uuid(), '${company}', '${otherBranch}'), (gen_random_uuid(), '${otherCompany}', '${branch}');
    INSERT INTO extinguisher_inspections VALUES (gen_random_uuid(), '${company}', '${branch}', 'OPTIMO'),
      (gen_random_uuid(), '${company}', '${branch}', 'REQUIERE_RECARGA'),
      (gen_random_uuid(), '${company}', '${otherBranch}', 'OPTIMO'), (gen_random_uuid(), '${otherCompany}', '${branch}', 'OPTIMO');
    INSERT INTO exit_checklist_items VALUES (gen_random_uuid(), '${company}', '${branch}', true),
      (gen_random_uuid(), '${company}', '${branch}', false),
      (gen_random_uuid(), '${company}', '${otherBranch}', true), (gen_random_uuid(), '${otherCompany}', '${branch}', true);
  `);
});
afterAll(async () => { await client?.close(); });

describe("audit dossier with real schema and SQL", () => {
  it("reports canonical civil-protection observations only for the company and branch", async () => {
    const response = await GET(new NextRequest(`http://localhost/api/compliance/audit-dossier?branchId=${branch}&format=json`));
    expect(response.status).toBe(200);
    const { dossier } = await response.json();
    expect(dossier.civilProtection).toEqual({ drillsCount: 1, extinguishersCount: 2, extinguishersOptimal: 1, exitsCount: 2, exitsClear: 1 });
    expect(dossier.imss).toEqual({ totalStaff: 1, withNss: 1, withRfc: 1, withCurp: 1 });
    expect(dossier.nom251.temperatureSummary.totalReadings).toBe(1);
  });

  it("returns a real PDF for the same scoped dossier", async () => {
    const response = await GET(new NextRequest(`http://localhost/api/compliance/audit-dossier?branchId=${branch}`));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it("rejects an employee before generating a dossier", async () => {
    state.role = "EMPLEADO";
    try {
      const response = await GET(new NextRequest(`http://localhost/api/compliance/audit-dossier?branchId=${branch}&format=json`));
      expect(response.status).toBe(403);
    } finally { state.role = "OWNER"; }
  });
});
