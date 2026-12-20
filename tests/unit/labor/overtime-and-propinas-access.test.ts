import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_A2 = "22222222-2222-4222-8222-222222222222";
const REQ_ID = "33333333-3333-4333-8333-333333333331";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "user-ger-1",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222221" as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
  shiftApprovalsFindFirst: vi.fn(),
  updateReturning: vi.fn(),
  insertReturning: vi.fn(),
  getPropinasHistory: vi.fn(),
  calculatePropinasDistribution: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: vi.fn(async () => mocks.auth),
  assertFunctionalPermission: vi.fn(),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireTenant: vi.fn(async () => ({ id: mocks.auth.tenantId })),
  requireAuth: vi.fn(async () => ({ user: mocks.auth.user })),
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/propinas-service", () => ({
  getPropinasHistory: mocks.getPropinasHistory,
  calculatePropinasDistribution: mocks.calculatePropinasDistribution,
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      shiftApprovals: { findFirst: mocks.shiftApprovalsFindFirst },
    },
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: mocks.insertReturning,
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => ({
          returning: mocks.updateReturning,
        })),
      })),
    })),
    transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        update: vi.fn(() => ({
          set: vi.fn(() => ({
            where: vi.fn(() => ({
              returning: mocks.updateReturning,
            })),
          })),
        })),
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(() => ({
              orderBy: vi.fn(() => ({
                limit: vi.fn(async () => []),
              })),
            })),
          })),
        })),
      }),
    ),
  },
}));

import { POST as postOvertime } from "@/app/api/overtime/requests/route";
import { POST as approveOvertime } from "@/app/api/overtime/requests/[id]/approve/route";
import { POST as rejectOvertime } from "@/app/api/overtime/requests/[id]/reject/route";
import { GET as getPropinas, POST as postPropinas } from "@/app/api/propinas/route";

describe("AF-21 — Overtime requests (RBAC, SoD, branch scope) and Propinas (RBAC, branch scope)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = COMPANY_A;
    mocks.auth.user = { id: "user-ger-1", role: "GERENTE", branchId: BRANCH_A1 };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.insertReturning.mockResolvedValue([{ id: REQ_ID }]);
    mocks.updateReturning.mockResolvedValue([{ id: REQ_ID, status: "REJECTED" }]);
    mocks.getPropinasHistory.mockResolvedValue([]);
    mocks.calculatePropinasDistribution.mockResolvedValue({
      propinaId: "prop-1",
      totalDistributedCents: 10000,
      staffCount: 2,
    });
  });

  it("blocks READONLY from creating overtime requests", async () => {
    mocks.auth.user = { id: "user-ro", role: "READONLY", branchId: BRANCH_A1 };

    const res = await postOvertime(
      new NextRequest("http://localhost/api/overtime/requests", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          title: "Cierre de turno",
          reason: "Alta demanda",
          startTime: "2026-12-20T22:00:00.000Z",
          endTime: "2026-12-20T23:30:00.000Z",
          durationMinutes: 90,
          overtimeMinutes: 90,
        }),
      }),
    );

    expect(res.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();
  });

  it("enforces SoD on overtime approve (blocks self-approval)", async () => {
    mocks.shiftApprovalsFindFirst.mockResolvedValue({
      id: REQ_ID,
      companyId: COMPANY_A,
      branchId: BRANCH_A1,
      approvalType: "OVERTIME",
      requestedBy: "user-ger-1",
      requestedFor: "user-ger-1",
      status: "PENDING",
      overtimeMinutes: 60,
    });

    const res = await approveOvertime(
      new NextRequest(`http://localhost/api/overtime/requests/${REQ_ID}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ comment: "Auto-aprobado" }),
      }),
      { params: Promise.resolve({ id: REQ_ID }) },
    );

    expect(res.status).toBe(403);
    expect(mocks.updateReturning).not.toHaveBeenCalled();
  });

  it("enforces branch scope and SoD on overtime reject", async () => {
    // Branch A1 manager trying to reject Branch A2 overtime request
    mocks.shiftApprovalsFindFirst.mockResolvedValue({
      id: REQ_ID,
      companyId: COMPANY_A,
      branchId: BRANCH_A2,
      approvalType: "OVERTIME",
      requestedBy: "emp-other",
      requestedFor: "emp-other",
      status: "PENDING",
    });

    const crossBranchRes = await rejectOvertime(
      new NextRequest(`http://localhost/api/overtime/requests/${REQ_ID}/reject`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "No autorizado" }),
      }),
      { params: Promise.resolve({ id: REQ_ID }) },
    );
    expect(crossBranchRes.status).toBe(403);
    expect(mocks.updateReturning).not.toHaveBeenCalled();

    // Self-rejection blocked by SoD
    mocks.shiftApprovalsFindFirst.mockResolvedValue({
      id: REQ_ID,
      companyId: COMPANY_A,
      branchId: BRANCH_A1,
      approvalType: "OVERTIME",
      requestedBy: "user-ger-1",
      requestedFor: "user-ger-1",
      status: "PENDING",
    });

    const selfRejectRes = await rejectOvertime(
      new NextRequest(`http://localhost/api/overtime/requests/${REQ_ID}/reject`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason: "Auto rechazo" }),
      }),
      { params: Promise.resolve({ id: REQ_ID }) },
    );
    expect(selfRejectRes.status).toBe(403);
    expect(mocks.updateReturning).not.toHaveBeenCalled();
  });

  it("enforces RBAC and branch scope on propinas GET and POST", async () => {
    // EMPLEADO cannot list all branches or create distributions
    mocks.auth.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    const empGet = await getPropinas(new NextRequest("http://localhost/api/propinas"));
    expect(empGet.status).toBe(403);
    expect(mocks.getPropinasHistory).not.toHaveBeenCalled();

    const empPost = await postPropinas(
      new NextRequest("http://localhost/api/propinas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          businessDate: "2026-12-20",
          shift: "COMPLETO",
          totalPoolCents: 10000,
        }),
      }),
    );
    expect(empPost.status).toBe(403);
    expect(mocks.calculatePropinasDistribution).not.toHaveBeenCalled();

    // READONLY cannot POST propinas
    mocks.auth.user = { id: "user-ro", role: "READONLY", branchId: BRANCH_A1 };
    const roPost = await postPropinas(
      new NextRequest("http://localhost/api/propinas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          businessDate: "2026-12-20",
          shift: "COMPLETO",
          totalPoolCents: 10000,
        }),
      }),
    );
    expect(roPost.status).toBe(403);
    expect(mocks.calculatePropinasDistribution).not.toHaveBeenCalled();

    // GERENTE of Branch A1 cannot POST propinas for Branch A2
    mocks.auth.user = { id: "user-ger-1", role: "GERENTE", branchId: BRANCH_A1 };
    const crossPost = await postPropinas(
      new NextRequest("http://localhost/api/propinas", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A2,
          businessDate: "2026-12-20",
          shift: "COMPLETO",
          totalPoolCents: 10000,
        }),
      }),
    );
    expect(crossPost.status).toBe(403);
    expect(mocks.calculatePropinasDistribution).not.toHaveBeenCalled();

    // ADMIN passing a foreign branch gets 404 from assertBranchOfCompany
    mocks.auth.user = { id: "user-admin", role: "ADMIN", branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignGet = await getPropinas(
      new NextRequest(`http://localhost/api/propinas?branchId=${BRANCH_A2}`),
    );
    expect(foreignGet.status).toBe(404);
    expect(mocks.getPropinasHistory).not.toHaveBeenCalled();
  });
});
