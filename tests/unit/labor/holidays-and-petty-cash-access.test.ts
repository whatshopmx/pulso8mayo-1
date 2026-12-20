import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_OTHER = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
    user: {
      id: "user-emp",
      role: "EMPLEADO",
      branchId: "22222222-2222-4222-8222-222222222221" as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
  createHoliday: vi.fn(),
  deleteHoliday: vi.fn(),
  syncOfficialHolidays: vi.fn(),
  getPettyCashAuditHistory: vi.fn(),
  getPettyCashConsolidado: vi.fn(),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireTenant: vi.fn(async () => ({ id: mocks.auth.tenantId })),
  requireAuth: vi.fn(async () => ({ user: mocks.auth.user })),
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
  withRoleAuth:
    (
      allowedRoles: string[],
      handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>,
    ) =>
    async (req: NextRequest) => {
      try {
        if (!allowedRoles.includes(mocks.auth.user.role)) {
          throw ApiError.forbidden("No tienes permisos para realizar esta acción.");
        }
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

vi.mock("@/lib/services/holiday-service", () => ({
  HolidayService: {
    listHolidays: vi.fn(async () => []),
    createHoliday: mocks.createHoliday,
    deleteHoliday: mocks.deleteHoliday,
    syncOfficialHolidays: mocks.syncOfficialHolidays,
  },
}));

vi.mock("@/lib/services/petty-cash-service", () => ({
  PETTY_CASH_MOVIMIENTOS_LIMIT: 100,
  getPettyCashAuditHistory: mocks.getPettyCashAuditHistory,
  getPettyCashConsolidado: mocks.getPettyCashConsolidado,
}));

import { POST as postHoliday, DELETE as deleteHoliday } from "@/app/api/holidays/route";
import { POST as syncHolidays } from "@/app/api/holidays/sync-official/route";
import { GET as getPettyCashTransactions } from "@/app/api/petty-cash/transactions/route";
import { GET as getPettyCashConsolidado } from "@/app/api/petty-cash/consolidado/route";

describe("AF-22 — Holidays write RBAC and Petty Cash read RBAC/branch ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = COMPANY_A;
    mocks.auth.branchId = BRANCH_A1;
    mocks.auth.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.createHoliday.mockResolvedValue({ id: "h-1" });
    mocks.deleteHoliday.mockResolvedValue(undefined);
    mocks.syncOfficialHolidays.mockResolvedValue({ inserted: 7 });
    mocks.getPettyCashAuditHistory.mockResolvedValue([]);
    mocks.getPettyCashConsolidado.mockResolvedValue({ funds: [], movements: [] });
  });

  it("blocks EMPLEADO and READONLY from creating or deleting holidays", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.auth.user = { id: `user-${role}`, role, branchId: BRANCH_A1 };

      const postRes = await postHoliday(
        new NextRequest("http://localhost/api/holidays", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Festivo local", date: "2026-12-25" }),
        }),
      );
      expect(postRes.status).toBe(403);
      expect(mocks.createHoliday).not.toHaveBeenCalled();

      const delRes = await deleteHoliday(
        new NextRequest("http://localhost/api/holidays?id=h-1", { method: "DELETE" }),
      );
      expect(delRes.status).toBe(403);
      expect(mocks.deleteHoliday).not.toHaveBeenCalled();
    }
  });

  it("blocks EMPLEADO and READONLY from syncing official holidays", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.auth.user = { id: `user-${role}`, role, branchId: BRANCH_A1 };

      const res = await syncHolidays(
        new NextRequest("http://localhost/api/holidays/sync-official", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ year: 2026 }),
        }),
      );
      expect(res.status).toBe(403);
      expect(mocks.syncOfficialHolidays).not.toHaveBeenCalled();
    }
  });

  it("blocks EMPLEADO from reading petty-cash transactions and validates branch ownership", async () => {
    mocks.auth.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    const empRes = await getPettyCashTransactions(
      new NextRequest("http://localhost/api/petty-cash/transactions"),
    );
    expect(empRes.status).toBe(403);
    expect(mocks.getPettyCashAuditHistory).not.toHaveBeenCalled();

    mocks.auth.user = { id: "user-admin", role: "ADMIN", branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getPettyCashTransactions(
      new NextRequest(`http://localhost/api/petty-cash/transactions?branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
    expect(mocks.getPettyCashAuditHistory).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO from reading petty-cash consolidado and validates branch ownership", async () => {
    mocks.auth.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    const empRes = await getPettyCashConsolidado(
      new NextRequest("http://localhost/api/petty-cash/consolidado"),
    );
    expect(empRes.status).toBe(403);
    expect(mocks.getPettyCashConsolidado).not.toHaveBeenCalled();

    mocks.auth.user = { id: "user-admin", role: "ADMIN", branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await getPettyCashConsolidado(
      new NextRequest(`http://localhost/api/petty-cash/consolidado?branchId=${BRANCH_OTHER}`),
    );
    expect(foreignRes.status).toBe(404);
    expect(mocks.getPettyCashConsolidado).not.toHaveBeenCalled();
  });
});
