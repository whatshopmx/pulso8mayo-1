import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_OTHER = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  sessionUser: {
    id: "user-emp",
    role: "EMPLEADO",
    companyId: "11111111-1111-4111-8111-111111111111" as string | null,
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
  },
  assertBranchOfCompany: vi.fn(),
  usersFindFirst: vi.fn(),
  usersFindMany: vi.fn(),
  calculateOvertime: vi.fn(),
  generateNOM035Report: vi.fn(),
  generateNOM035PDF: vi.fn(),
  selectResult: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({ user: mocks.sessionUser })),
    },
  },
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/labor-calculator", () => ({
  LaborCalculator: {
    calculateOvertime: mocks.calculateOvertime,
  },
}));

vi.mock("@/lib/services/ComplianceReportService", () => ({
  complianceReportService: {
    generateNOM035Report: mocks.generateNOM035Report,
    generateNOM035PDF: mocks.generateNOM035PDF,
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      users: {
        findFirst: mocks.usersFindFirst,
        findMany: mocks.usersFindMany,
      },
      employeeProfiles: {
        findMany: vi.fn(async () => []),
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        leftJoin: vi.fn(() => ({
          leftJoin: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: mocks.selectResult,
            })),
          })),
        })),
      })),
    })),
  },
}));

import { GET as getLaborComplianceReport } from "@/app/api/reports/labor-compliance/route";
import { GET as getAttendanceReport } from "@/app/api/reports/attendance/route";
import { GET as getOvertimeReport } from "@/app/api/reports/overtime/route";
import { POST as postNom035 } from "@/app/api/reports/nom-035/route";

describe("AF-26 — M07 labor-compliance, attendance, overtime, and NOM-035 reports isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sessionUser = {
      id: "user-emp",
      role: "EMPLEADO",
      companyId: COMPANY_A,
      branchId: BRANCH_A1,
    };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.usersFindFirst.mockResolvedValue(null);
    mocks.usersFindMany.mockResolvedValue([]);
    mocks.calculateOvertime.mockResolvedValue({
      userId: "foreign-user",
      userName: "Foreign",
      totalWorkMinutes: 600,
      regularMinutes: 480,
      overtimeMinutes: 120,
      doubleTimeMinutes: 120,
      tripleTimeMinutes: 0,
      dailyBreakdown: [],
    });
    mocks.generateNOM035Report.mockResolvedValue({ summary: {} });
    mocks.generateNOM035PDF.mockResolvedValue(new ArrayBuffer(8));
    mocks.selectResult.mockResolvedValue([]);
  });

  it("blocks EMPLEADO and foreign branch on reports/labor-compliance", async () => {
    const empRes = await getLaborComplianceReport(
      new NextRequest("http://localhost/api/reports/labor-compliance?startDate=2026-12-01&endDate=2026-12-20"),
    );
    expect(empRes.status).toBe(403);

    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getLaborComplianceReport(
      new NextRequest(`http://localhost/api/reports/labor-compliance?startDate=2026-12-01&endDate=2026-12-20&branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
  });

  it("blocks EMPLEADO querying others and foreign branch on reports/attendance", async () => {
    const empAllRes = await getAttendanceReport(
      new NextRequest("http://localhost/api/reports/attendance?startDate=2026-12-01&endDate=2026-12-20"),
    );
    expect(empAllRes.status).toBe(403);

    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getAttendanceReport(
      new NextRequest(`http://localhost/api/reports/attendance?startDate=2026-12-01&endDate=2026-12-20&branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
  });

  it("blocks IDOR cross-tenant userId lookup on reports/overtime", async () => {
    // EMPLEADO trying to read another user's overtime
    const empOtherRes = await getOvertimeReport(
      new NextRequest("http://localhost/api/reports/overtime?startDate=2026-12-01&endDate=2026-12-20&userId=other-user"),
    );
    expect(empOtherRes.status).toBe(403);
    expect(mocks.calculateOvertime).not.toHaveBeenCalled();

    // ADMIN trying to read a user from another company
    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.usersFindFirst.mockResolvedValueOnce(null);
    const foreignUserRes = await getOvertimeReport(
      new NextRequest("http://localhost/api/reports/overtime?startDate=2026-12-01&endDate=2026-12-20&userId=foreign-user"),
    );
    expect(foreignUserRes.status).toBe(404);
    expect(mocks.calculateOvertime).not.toHaveBeenCalled();
  });

  it("validates branch ownership via assertBranchOfCompany on reports/nom-035 POST", async () => {
    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );

    const res = await postNom035(
      new NextRequest("http://localhost/api/reports/nom-035", {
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
    expect(mocks.generateNOM035Report).not.toHaveBeenCalled();
  });
});
