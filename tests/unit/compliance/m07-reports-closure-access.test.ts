import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_OTHER = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "user-emp",
      role: "EMPLEADO",
      companyId: "11111111-1111-4111-8111-111111111111" as string | null,
      branchId: "22222222-2222-4222-8222-222222222221" as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
  insertReturning: vi.fn(),
  selectResult: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({ user: mocks.auth.user })),
    },
  },
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mocks.auth });
      } catch (err) {
        if (err instanceof ApiError) {
          return new Response(JSON.stringify({ error: err.message }), {
            status: err.statusCode,
            headers: { "content-type": "application/json" },
          });
        }
        throw err;
      }
    },
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          orderBy: mocks.selectResult,
        })),
        innerJoin: vi.fn(() => ({
          where: mocks.selectResult,
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: mocks.insertReturning,
      })),
    })),
  },
}));

import { GET as getEmployeeAnalytics } from "@/app/api/reports/employee-analytics/route";
import { GET as getScheduledReports, POST as postScheduledReport } from "@/app/api/reports/scheduled/route";
import { GET as getReportTemplates, POST as postReportTemplate } from "@/app/api/reports/templates/route";
import { GET as getIncidentsReport } from "@/app/api/reports/incidents/route";

describe("AF-27 — M07 closure: employee-analytics, scheduled reports, templates, and incidents report RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = COMPANY_A;
    mocks.auth.user = {
      id: "user-emp",
      role: "EMPLEADO",
      companyId: COMPANY_A,
      branchId: BRANCH_A1,
    };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.insertReturning.mockResolvedValue([{ id: "tpl-1" }]);
    mocks.selectResult.mockResolvedValue([]);
  });

  it("blocks EMPLEADO and foreign branch on reports/employee-analytics", async () => {
    const empRes = await getEmployeeAnalytics(
      new NextRequest("http://localhost/api/reports/employee-analytics?reportType=compensation-report"),
    );
    expect(empRes.status).toBe(403);

    mocks.auth.user = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getEmployeeAnalytics(
      new NextRequest(`http://localhost/api/reports/employee-analytics?reportType=employee-roster&branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
  });

  it("blocks EMPLEADO on GET/POST and READONLY on POST for reports/scheduled", async () => {
    const empGet = await getScheduledReports();
    expect(empGet.status).toBe(403);

    mocks.auth.user = { id: "user-ro", role: "READONLY", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const roPost = await postScheduledReport(
      new NextRequest("http://localhost/api/reports/scheduled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Diario",
          dataSource: "employees",
          schedule: { frequency: "DAILY" },
        }),
      }),
    );
    expect(roPost.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();

    mocks.auth.user = { id: "user-ger", role: "GERENTE", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const crossPost = await postScheduledReport(
      new NextRequest("http://localhost/api/reports/scheduled", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "Diario",
          dataSource: "employees",
          branchId: BRANCH_OTHER,
          schedule: { frequency: "DAILY" },
        }),
      }),
    );
    expect(crossPost.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO on GET/POST and READONLY on POST for reports/templates", async () => {
    const empGet = await getReportTemplates();
    expect(empGet.status).toBe(403);

    mocks.auth.user = { id: "user-ro", role: "READONLY", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const roPost = await postReportTemplate(
      new NextRequest("http://localhost/api/reports/templates", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Custom", dataSource: "employees" }),
      }),
    );
    expect(roPost.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO on reports/incidents CSV export", async () => {
    const empRes = await getIncidentsReport(
      new Request("http://localhost/api/reports/incidents"),
    );
    expect(empRes.status).toBe(403);
  });
});
