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
  getComplianceServicesByBranch: vi.fn(),
  createComplianceService: vi.fn(),
  shiftSessionsFindMany: vi.fn(),
  plannedShiftsFindMany: vi.fn(),
  branchesFindMany: vi.fn(),
  selectBranches: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({ user: mocks.sessionUser })),
    },
  },
}));

vi.mock("@/lib/tenant-context", () => ({
  requireTenant: vi.fn(async () => ({
    id: mocks.sessionUser.companyId,
    branchId: mocks.sessionUser.branchId,
  })),
  requireAuth: vi.fn(async () => ({ user: mocks.sessionUser })),
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/equipment-service", () => ({
  equipmentService: {
    getComplianceServicesByBranch: mocks.getComplianceServicesByBranch,
    createComplianceService: mocks.createComplianceService,
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      shiftSessions: { findMany: mocks.shiftSessionsFindMany },
      plannedShifts: { findMany: mocks.plannedShiftsFindMany },
      branches: { findMany: mocks.branchesFindMany },
      companies: { findFirst: vi.fn(async () => ({ id: "foreign-company" })) },
      users: { findFirst: vi.fn(async () => null) },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: mocks.selectBranches,
      })),
    })),
  },
}));

import { GET as getLaborCompliance } from "@/app/api/analytics/labor-compliance/route";
import { GET as getComplianceTrends } from "@/app/api/analytics/compliance/trends/route";
import {
  GET as getComplianceServices,
  POST as postComplianceService,
} from "@/app/api/compliance-services/route";
import { GET as getTemperatureMonitoring } from "@/app/api/analytics/temperature-monitoring/route";

describe("AF-24 — M07 Food Safety & Compliance RBAC, tenant isolation, and branch scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.sessionUser = {
      id: "user-emp",
      role: "EMPLEADO",
      companyId: COMPANY_A,
      branchId: BRANCH_A1,
    };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.getComplianceServicesByBranch.mockResolvedValue([]);
    mocks.createComplianceService.mockResolvedValue({ id: "svc-1" });
    mocks.shiftSessionsFindMany.mockResolvedValue([]);
    mocks.plannedShiftsFindMany.mockResolvedValue([]);
    mocks.branchesFindMany.mockResolvedValue([{ id: BRANCH_A1, name: "Sucursal A1" }]);
    mocks.selectBranches.mockResolvedValue([{ id: BRANCH_A1, name: "Sucursal A1" }]);
  });

  it("blocks EMPLEADO on labor-compliance and fails closed for foreign branch", async () => {
    const empRes = await getLaborCompliance(
      new NextRequest("http://localhost/api/analytics/labor-compliance"),
    );
    expect(empRes.status).toBe(403);
    expect(mocks.shiftSessionsFindMany).not.toHaveBeenCalled();

    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getLaborCompliance(
      new NextRequest(`http://localhost/api/analytics/labor-compliance?branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
    expect(mocks.shiftSessionsFindMany).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO and foreign branch on compliance/trends and removes firstCompany fallback", async () => {
    const empRes = await getComplianceTrends(
      new Request("http://localhost/api/analytics/compliance/trends"),
    );
    expect(empRes.status).toBe(403);

    mocks.sessionUser = { id: "user-admin", role: "ADMIN", companyId: COMPANY_A, branchId: null };
    const foreignRes = await getComplianceTrends(
      new Request(`http://localhost/api/analytics/compliance/trends?branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(403);

    mocks.sessionUser = { id: "user-admin-no-co", role: "ADMIN", companyId: null, branchId: null };
    const noCoRes = await getComplianceTrends(
      new Request("http://localhost/api/analytics/compliance/trends"),
    );
    expect(noCoRes.status).toBe(400);
  });

  it("enforces RBAC and branch scope on compliance-services GET and POST", async () => {
    const empGet = await getComplianceServices(
      new NextRequest("http://localhost/api/compliance-services"),
    );
    expect(empGet.status).toBe(403);
    expect(mocks.getComplianceServicesByBranch).not.toHaveBeenCalled();

    mocks.sessionUser = { id: "user-ro", role: "READONLY", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const roPost = await postComplianceService(
      new NextRequest("http://localhost/api/compliance-services", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          serviceType: "FUMIGACION",
          serviceName: "Control de plagas",
          frequency: "MONTHLY",
        }),
      }),
    );
    expect(roPost.status).toBe(403);
    expect(mocks.createComplianceService).not.toHaveBeenCalled();

    mocks.sessionUser = { id: "user-ger", role: "GERENTE", companyId: COMPANY_A, branchId: BRANCH_A1 };
    const crossPost = await postComplianceService(
      new NextRequest("http://localhost/api/compliance-services", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_OTHER,
          serviceType: "FUMIGACION",
          serviceName: "Control de plagas",
          frequency: "MONTHLY",
        }),
      }),
    );
    expect(crossPost.status).toBe(403);
    expect(mocks.createComplianceService).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO on temperature-monitoring analytics", async () => {
    const empRes = await getTemperatureMonitoring(
      new NextRequest("http://localhost/api/analytics/temperature-monitoring"),
    );
    expect(empRes.status).toBe(403);
  });
});
