import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const SELF_ID = "u-self-1";
const OTHER_ID = "u-other-2";

const authState = {
  user: {
    id: SELF_ID,
    role: "ADMIN" as const,
    companyId: "11111111-1111-4111-8111-111111111111",
    branchId: null as string | null,
    email: "actor@example.invalid",
    name: "Actor",
    functionalProfile: "RH" as string | null | undefined,
  },
  tenantId: "11111111-1111-4111-8111-111111111111",
  branchId: null as string | null,
};

vi.mock("@/lib/api/with-auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/with-auth")>("@/lib/api/with-auth");
  const { ApiHandler } = await import("@/lib/api/response");
  const wrap =
    (handler: (req: NextRequest, ctx: { auth: typeof authState; params?: Promise<Record<string, string>> }) => Promise<Response>) =>
    async (req: NextRequest, ctx?: { params?: Promise<Record<string, string>> }) => {
      try {
        return await handler(req, { ...ctx, auth: authState });
      } catch (error) {
        return ApiHandler.error(error);
      }
    };
  return {
    assertFunctionalPermission: actual.assertFunctionalPermission,
    requireTenantAuth: vi.fn(async () => authState),
    withTenantAuth: wrap,
  };
});

function makeChain(rows: unknown[] = []) {
  const promise = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    from: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    orderBy: () => chain,
    groupBy: () => chain,
    limit: () => chain,
    offset: () => chain,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn((shape?: Record<string, unknown>) => {
      if (shape && "count" in shape) return makeChain([{ count: 0 }]);
      return makeChain([]);
    }),
    insert: vi.fn(() => ({
      values: () => ({
        returning: async () => [{ id: "rec-1" }],
      }),
    })),
    update: vi.fn(() => ({
      set: () => ({
        where: () => ({
          returning: async () => [{ id: "c-1", baseSalary: 1500000, effectiveSalaryCents: null }],
        }),
      }),
    })),
    delete: vi.fn(() => ({
      where: async () => [],
    })),
    query: {
      employeeContracts: {
        findFirst: vi.fn(async () => ({
          id: "c-1",
          userId: OTHER_ID,
          companyId: authState.tenantId,
          baseSalary: 1200000,
          effectiveSalaryCents: null,
        })),
      },
      employeeProfiles: {
        findFirst: vi.fn(async () => ({ id: "ep-1", userId: OTHER_ID })),
      },
      users: {
        findFirst: vi.fn(async () => ({ id: OTHER_ID, companyId: authState.tenantId, branchId: null })),
      },
    },
  },
}));

vi.mock("@/lib/services/employee-service", () => ({
  EmployeeService: {
    createEmployee: vi.fn(async () => ({ id: "emp-new-1" })),
  },
  resolvePayrollPracticeMode: vi.fn(() => "FORMAL"),
}));

vi.mock("@/lib/services/tenant-config-service", () => ({
  getTenantOperatingConfig: vi.fn(async () => ({ payrollPracticeMode: "FORMAL" })),
}));

vi.mock("@/lib/services/audit-service", () => ({
  AuditService: {
    logEmployeeAction: vi.fn(async () => undefined),
  },
}));

vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: {
    sendDocumentExpirationAlert: vi.fn(async () => undefined),
  },
}));

import { GET as getAudit, POST as postAudit } from "@/app/api/employees/audit/route";
import { POST as createEmployee } from "@/app/api/employees/create/route";
import { GET as getExpiringDocs, POST as postExpiringDocs } from "@/app/api/employees/documents/expiring/route";
import { GET as getLifecycle, POST as postLifecycle, PATCH as patchLifecycle, DELETE as deleteLifecycle } from "@/app/api/employees/lifecycle/route";
import { GET as searchEmployees, POST as saveSearch, DELETE as deleteSearch } from "@/app/api/employees/search/route";
import { PATCH as patchContract } from "@/app/api/employees/contracts/[id]/route";
import { GET as getBenefits, POST as postBenefit } from "@/app/api/employees/[id]/benefits/route";
import { GET as getContracts } from "@/app/api/employees/[id]/contracts/route";
import { GET as getDocuments } from "@/app/api/employees/[id]/documents/route";
import { GET as getTraining, POST as postTraining } from "@/app/api/employees/[id]/training/route";

describe("CF-05.g7 — rutas secundarias de RH (app/api/employees/*)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user.functionalProfile = "RH";
  });

  it("RH puede operar las 10 rutas secundarias de expedientes de empleados", async () => {
    expect((await getAudit(new NextRequest("http://localhost/api/employees/audit"))).status).toBe(200);
    expect(
      (
        await createEmployee(
          new NextRequest("http://localhost/api/employees/create", {
            method: "POST",
            body: JSON.stringify({
              userName: "Ana",
              userEmail: "ana@example.invalid",
              employeeNumber: "EMP-99",
              position: "Mesera",
              department: "Piso",
              hireDate: "2026-11-01",
              companyId: authState.tenantId,
            }),
          }),
        )
      ).status,
    ).toBe(201);
    expect((await getExpiringDocs(new NextRequest("http://localhost/api/employees/documents/expiring"))).status).toBe(200);
    expect((await getLifecycle(new NextRequest("http://localhost/api/employees/lifecycle"))).status).toBe(200);
    expect((await searchEmployees(new NextRequest("http://localhost/api/employees/search"))).status).toBe(200);
    expect(
      (
        await patchContract(
          new NextRequest("http://localhost/api/employees/contracts/c-1", {
            method: "PATCH",
            body: JSON.stringify({ baseSalaryCents: 1500000 }),
          }),
          { params: Promise.resolve({ id: "c-1" }) },
        )
      ).status,
    ).toBe(200);
    expect((await getBenefits(new NextRequest("http://localhost/api/employees/other/benefits"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(200);
    expect((await getContracts(new NextRequest("http://localhost/api/employees/other/contracts"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(200);
    expect((await getDocuments(new NextRequest("http://localhost/api/employees/other/documents"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(200);
    expect((await getTraining(new NextRequest("http://localhost/api/employees/other/training"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(200);
  });

  it("FINANZAS, COMPRAS, perfil inválido y perfil null reciben 403 en las 10 rutas (excepto autoservicio propio en GET [id]/*)", async () => {
    for (const denied of ["FINANZAS", "COMPRAS", "INVALID", null] as const) {
      authState.user.functionalProfile = denied;

      expect((await getAudit(new NextRequest("http://localhost/api/employees/audit"))).status).toBe(403);
      expect((await postAudit(new NextRequest("http://localhost/api/employees/audit", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await createEmployee(new NextRequest("http://localhost/api/employees/create", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getExpiringDocs(new NextRequest("http://localhost/api/employees/documents/expiring"))).status).toBe(403);
      expect((await postExpiringDocs(new NextRequest("http://localhost/api/employees/documents/expiring", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getLifecycle(new NextRequest("http://localhost/api/employees/lifecycle"))).status).toBe(403);
      expect((await postLifecycle(new NextRequest("http://localhost/api/employees/lifecycle", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await patchLifecycle(new NextRequest("http://localhost/api/employees/lifecycle", { method: "PATCH", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await deleteLifecycle(new NextRequest("http://localhost/api/employees/lifecycle?onboardingId=o-1", { method: "DELETE" }))).status).toBe(403);
      expect((await searchEmployees(new NextRequest("http://localhost/api/employees/search"))).status).toBe(403);
      expect((await saveSearch(new NextRequest("http://localhost/api/employees/search", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await deleteSearch(new NextRequest("http://localhost/api/employees/search?id=s-1", { method: "DELETE" }))).status).toBe(403);
      expect(
        (
          await patchContract(
            new NextRequest("http://localhost/api/employees/contracts/c-1", {
              method: "PATCH",
              body: JSON.stringify({ baseSalaryCents: 1500000 }),
            }),
            { params: Promise.resolve({ id: "c-1" }) },
          )
        ).status,
      ).toBe(403);

      // Expediente de TERCERO: 403
      expect((await getBenefits(new NextRequest("http://localhost/api/employees/other/benefits"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(403);
      expect((await postBenefit(new NextRequest("http://localhost/api/employees/other/benefits", { method: "POST", body: JSON.stringify({}) }), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(403);
      expect((await getContracts(new NextRequest("http://localhost/api/employees/other/contracts"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(403);
      expect((await getDocuments(new NextRequest("http://localhost/api/employees/other/documents"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(403);
      expect((await getTraining(new NextRequest("http://localhost/api/employees/other/training"), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(403);
      expect((await postTraining(new NextRequest("http://localhost/api/employees/other/training", { method: "POST", body: JSON.stringify({}) }), { params: Promise.resolve({ id: OTHER_ID }) })).status).toBe(403);
    }

    // Autoservicio propio preservado para FINANZAS/COMPRAS en GET [id]/*
    authState.user.functionalProfile = "FINANZAS";
    expect((await getBenefits(new NextRequest("http://localhost/api/employees/self/benefits"), { params: Promise.resolve({ id: SELF_ID }) })).status).toBe(200);
    expect((await getContracts(new NextRequest("http://localhost/api/employees/self/contracts"), { params: Promise.resolve({ id: SELF_ID }) })).status).toBe(200);
    expect((await getDocuments(new NextRequest("http://localhost/api/employees/self/documents"), { params: Promise.resolve({ id: SELF_ID }) })).status).toBe(200);
    expect((await getTraining(new NextRequest("http://localhost/api/employees/self/training"), { params: Promise.resolve({ id: SELF_ID }) })).status).toBe(200);
  });
});
