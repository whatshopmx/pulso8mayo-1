import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_A2 = "22222222-2222-4222-8222-222222222222";
const BRANCH_OTHER = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  sessionUser: {
    id: "user-emp",
    role: "EMPLEADO",
    companyId: "11111111-1111-4111-8111-111111111111" as string | null,
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
  },
  assertBranchOfCompany: vi.fn(),
  detectViolations: vi.fn(),
  branchesFindFirst: vi.fn(),
  generateReport: vi.fn(),
  generateNOM251Report: vi.fn(),
  generatePDF: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({ user: mocks.sessionUser })),
    },
  },
  getSession: vi.fn(async () => ({ user: mocks.sessionUser })),
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/reports/lft-violation-reporter", () => ({
  lftViolationDetector: {
    detectViolations: mocks.detectViolations,
  },
  LFTViolationDetector: {
    exportToCSV: vi.fn(() => "csv"),
  },
}));

vi.mock("@/lib/services/ComplianceReportService", () => ({
  ComplianceReportService: class {
    generateReport = mocks.generateReport;
    generateNOM251Report = mocks.generateNOM251Report;
    generateNOM035Report = vi.fn(async () => ({ ok: true }));
  },
  complianceReportService: {
    generateNOM251Report: mocks.generateNOM251Report,
    generatePDF: mocks.generatePDF,
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      branches: { findFirst: mocks.branchesFindFirst },
    },
  },
}));

import { GET as getLftViolations } from "@/app/api/reports/lft-violations/route";
import {
  GET as getComplianceReport,
  POST as postComplianceReport,
} from "@/app/api/reports/compliance/route";
import { POST as postNom251 } from "@/app/api/reports/nom-251/route";

describe("AF-25 — M07 compliance reports RBAC, tenant isolation, and branch ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sessionUser = {
      id: "user-emp",
      role: "EMPLEADO",
      companyId: COMPANY_A,
      branchId: BRANCH_A1,
    };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.detectViolations.mockResolvedValue([]);
    mocks.branchesFindFirst.mockResolvedValue({ id: BRANCH_A2, companyId: COMPANY_A });
    mocks.generateReport.mockResolvedValue(new Uint8Array([1, 2, 3]));
    mocks.generateNOM251Report.mockResolvedValue({ summary: {} });
    mocks.generatePDF.mockResolvedValue(new ArrayBuffer(8));
  });

  it("blocks EMPLEADO, scopes by companyId, and validates branch ownership on lft-violations", async () => {
    const empRes = await getLftViolations(
      new NextRequest("http://localhost/api/reports/lft-violations?startDate=2026-12-01&endDate=2026-12-20"),
    );
    expect(empRes.status).toBe(403);
    expect(mocks.detectViolations).not.toHaveBeenCalled();

    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    const adminRes = await getLftViolations(
      new NextRequest("http://localhost/api/reports/lft-violations?startDate=2026-12-01&endDate=2026-12-20"),
    );
    expect(adminRes.status).toBe(200);
    expect(mocks.detectViolations).toHaveBeenCalledWith(
      expect.any(Date),
      expect.any(Date),
      undefined,
      COMPANY_A,
    );

    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getLftViolations(
      new NextRequest(`http://localhost/api/reports/lft-violations?startDate=2026-12-01&endDate=2026-12-20&branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
  });

  it("enforces RBAC and branch scope on reports/compliance GET and POST", async () => {
    const empGet = await getComplianceReport(
      new NextRequest(`http://localhost/api/reports/compliance?type=NOM-251&branchId=${BRANCH_A1}&startDate=2026-12-01&endDate=2026-12-20`),
    );
    expect(empGet.status).toBe(403);
    expect(mocks.generateReport).not.toHaveBeenCalled();

    mocks.sessionUser = { id: "user-ger", role: "GERENTE", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const crossGet = await getComplianceReport(
      new NextRequest(`http://localhost/api/reports/compliance?type=NOM-251&branchId=${BRANCH_A2}&startDate=2026-12-01&endDate=2026-12-20`),
    );
    expect(crossGet.status).toBe(403);
    expect(mocks.generateReport).not.toHaveBeenCalled();

    mocks.sessionUser = { id: "user-ro", role: "READONLY", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const roPost = await postComplianceReport(
      new NextRequest("http://localhost/api/reports/compliance", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "NOM-251",
          branchId: BRANCH_A1,
          startDate: "2026-12-01",
          endDate: "2026-12-20",
        }),
      }),
    );
    expect(roPost.status).toBe(403);
    expect(mocks.generateReport).not.toHaveBeenCalled();
  });

  it("validates branch ownership via assertBranchOfCompany on reports/nom-251 POST", async () => {
    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );

    const res = await postNom251(
      new NextRequest("http://localhost/api/reports/nom-251", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_OTHER,
          startDate: "2026-12-01",
          endDate: "2026-12-20",
        }),
      }),
    );

    expect(res.status).toBe(404);
    expect(mocks.generateNOM251Report).not.toHaveBeenCalled();
  });
});
