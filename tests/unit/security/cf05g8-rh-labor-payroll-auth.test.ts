import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const SELF_ID = "u-self-1";
const OTHER_ID = "u-other-2";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";

const authState = {
  user: {
    id: SELF_ID,
    role: "ADMIN" as const,
    companyId: "11111111-1111-4111-8111-111111111111",
    branchId: BRANCH_ID as string | null,
    email: "actor@example.invalid",
    name: "Actor",
    functionalProfile: "RH" as string | null | undefined,
  },
  tenantId: "11111111-1111-4111-8111-111111111111",
  branchId: BRANCH_ID as string | null,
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
    loadPersistedFunctionalProfile: vi.fn(async () => authState.user.functionalProfile),
    requireTenantAuth: vi.fn(async () => authState),
    withTenantAuth: wrap,
  };
});

vi.mock("@/lib/auth", () => ({
  auth: {
    api: {
      getSession: vi.fn(async () => ({ user: authState.user })),
    },
  },
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/labor/attendance-scope", () => ({
  requireAttendanceAccess: vi.fn(async () => ({
    userId: authState.user.id,
    role: authState.user.role,
    companyId: authState.tenantId,
    branchId: authState.branchId,
    functionalProfile: authState.user.functionalProfile,
  })),
  alcanceDeListado: vi.fn(async () => undefined),
  descansosDeSesiones: vi.fn(() => undefined),
}));

vi.mock("@/lib/services/vacation-access", () => ({
  resolveVacationScope: vi.fn(async () => ({ kind: "COMPANY", companyId: authState.tenantId })),
  vacationScopeCondition: vi.fn(() => undefined),
  assertVacationUserPermission: vi.fn(),
}));

vi.mock("@/lib/db/vacation-runtime", () => ({
  withVacationTransaction: vi.fn(async (_u: unknown, fn: (tx: unknown, rt: unknown) => Promise<unknown>) =>
    fn(
      {
        select: () => makeChain([]),
        query: {
          vacationRequests: {
            findFirst: async () => ({ id: "v-1", userId: OTHER_ID, companyId: authState.tenantId, status: "PENDING" }),
          },
        },
        update: () => ({
          set: () => ({
            where: () => ({
              returning: async () => [{ id: "v-1", userId: OTHER_ID, companyId: authState.tenantId, status: "APPROVED", startDate: new Date("2026-12-01"), endDate: new Date("2026-12-02") }],
            }),
          }),
        }),
      },
      {},
    ),
  ),
}));

function makeChain(rows: unknown[] = []) {
  const promise = Promise.resolve(rows);
  const chain: Record<string, unknown> = {
    from: () => chain,
    leftJoin: () => chain,
    where: () => chain,
    orderBy: () => chain,
    limit: () => chain,
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
  return chain;
}

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => makeChain([])),
    insert: vi.fn(() => ({
      values: () => ({
        returning: async () => [{ id: "rec-1" }],
      }),
    })),
    update: vi.fn(() => ({
      set: () => ({
        where: () => ({
          returning: async () => [{ id: "rec-1", status: "APPROVED" }],
        }),
      }),
    })),
    // This suite checks functional authorization. Real transaction effects
    // and overtime minutes are covered by overtime-approval-runtime.test.ts.
    transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({
      update: () => ({ set: () => ({ where: () => ({
        returning: async () => [{ id: "ot-1", status: "APPROVED", overtimeMinutes: 0 }],
      }) }) }),
    })),
    query: {
      shiftApprovals: {
        findFirst: vi.fn(async () => ({ id: "ot-1", status: "PENDING", branchId: BRANCH_ID })),
      },
      shiftSessions: {
        findMany: vi.fn(async () => []),
        findFirst: vi.fn(async () => ({ id: "ss-1", userId: OTHER_ID, branchId: BRANCH_ID, totalWorkMinutes: 300 })),
      },
      users: { findFirst: vi.fn(async () => ({ id: OTHER_ID, name: "Juan" })) },
    },
  },
}));

vi.mock("@/lib/services/vacation-history-grants-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/vacation-history-grants-service")>(
    "@/lib/services/vacation-history-grants-service",
  );
  return {
    ...actual,
    getVacationHistory: vi.fn(async () => ({ entries: [] })),
    openVacationHistoryStream: vi.fn(async () => ({ created: true })),
    extendVacationHistoryCoverage: vi.fn(async () => ({ created: false })),
    grantVacationHistoryDays: vi.fn(async () => ({ created: true })),
    revokeVacationHistoryGrant: vi.fn(async () => ({ created: false })),
  };
});

vi.mock("@/lib/services/leave-balance-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/leave-balance-service")>(
    "@/lib/services/leave-balance-service",
  );
  return {
    ...actual,
    getLeaveBalances: vi.fn(async () => []),
    setLeaveEntitlement: vi.fn(async () => ({ balance: {}, changed: true, created: true })),
    accrueLeaveEntitlements: vi.fn(async () => ({ processed: 0 })),
  };
});

vi.mock("@/lib/services/leave-request-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/leave-request-service")>(
    "@/lib/services/leave-request-service",
  );
  return {
    ...actual,
    listLeaveRequests: vi.fn(async () => ({ requests: [] })),
    createLeaveRequest: vi.fn(async () => ({ id: "lr-1" })),
    decideLeaveRequest: vi.fn(async () => ({ id: "lr-1", status: "APPROVED" })),
    cancelLeaveRequest: vi.fn(async () => ({ id: "lr-1", status: "CANCELLED" })),
  };
});

vi.mock("@/lib/services/shift-service", () => ({
  ShiftService: {
    registerEmergencyDeparture: vi.fn(async () => ({ ok: true })),
  },
}));

vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: {
    sendNotification: vi.fn(async () => undefined),
  },
}));

import { GET as getVacations } from "@/app/api/vacations/route";
import { POST as approveVacation } from "@/app/api/vacations/approve/route";
import { GET as getVacationHistory, POST as mutateVacationHistory } from "@/app/api/vacations/history/route";
import { GET as getLeaveBalances, POST as setLeaveEntitlement, PATCH as accrueLeave } from "@/app/api/leave/balances/route";
import { GET as listLeaveRequests, POST as createLeaveRequest, PATCH as decideLeaveRequest } from "@/app/api/leave/requests/route";
import { GET as listLeaveTypes, POST as createLeaveType, PATCH as updateLeaveType } from "@/app/api/leave/types/route";
import { GET as listOvertime } from "@/app/api/overtime/requests/route";
import { POST as approveOvertime } from "@/app/api/overtime/requests/[id]/approve/route";
import { POST as rejectOvertime } from "@/app/api/overtime/requests/[id]/reject/route";
import { POST as sendBulkReminders } from "@/app/api/labor/breaks/send-bulk-reminders/route";
import { POST as sendReminder } from "@/app/api/labor/breaks/send-reminder/route";
import { GET as getBreaksStatus } from "@/app/api/labor/breaks/status/route";
import { POST as registerEmergencyDeparture } from "@/app/api/labor/emergency-departure/route";
import { buildOwnershipScope, evaluateAccess } from "@/lib/rbac/abac";

describe("CF-05.g8 — RH: vacaciones, permisos, horas extra, descansos y nómina SENSITIVE", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user.functionalProfile = "RH";
  });

  it("RH puede operar las 13 rutas y ejecutar/validar nómina SENSITIVE", async () => {
    expect((await getVacationHistory(new NextRequest(`http://localhost/api/vacations/history?userId=${OTHER_ID}`))).status).toBe(200);
    expect((await getLeaveBalances(new NextRequest(`http://localhost/api/leave/balances?userId=${OTHER_ID}`))).status).toBe(200);
    expect((await listLeaveRequests(new NextRequest("http://localhost/api/leave/requests"))).status).toBe(200);
    expect((await decideLeaveRequest(new NextRequest("http://localhost/api/leave/requests?id=lr-1&action=approve", { method: "PATCH", body: JSON.stringify({}) }))).status).toBe(200);
    expect((await listLeaveTypes(new NextRequest("http://localhost/api/leave/types"))).status).toBe(200);
    expect((await listOvertime(new NextRequest("http://localhost/api/overtime/requests"))).status).toBe(200);
    expect((await approveOvertime(new NextRequest("http://localhost/api/overtime/requests/ot-1/approve", { method: "POST", body: JSON.stringify({}) }), { params: Promise.resolve({ id: "ot-1" }) })).status).toBe(200);
    expect((await rejectOvertime(new NextRequest("http://localhost/api/overtime/requests/ot-1/reject", { method: "POST", body: JSON.stringify({ reason: "No autorizado" }) }), { params: Promise.resolve({ id: "ot-1" }) })).status).toBe(200);
    expect((await sendBulkReminders(new NextRequest("http://localhost/api/labor/breaks/send-bulk-reminders", { method: "POST", body: JSON.stringify({}) }))).status).toBe(200);
    expect((await sendReminder(new NextRequest("http://localhost/api/labor/breaks/send-reminder", { method: "POST", body: JSON.stringify({ userId: OTHER_ID, phone: "5512345678" }) }))).status).toBe(200);
    expect((await getBreaksStatus(new NextRequest("http://localhost/api/labor/breaks/status"))).status).toBe(200);
    expect(
      (
        await registerEmergencyDeparture(
          new NextRequest("http://localhost/api/labor/emergency-departure", {
            method: "POST",
            body: JSON.stringify({ userId: OTHER_ID, branchId: BRANCH_ID, reason: "Emergencia médica familiar" }),
          }),
        )
      ).status,
    ).toBe(200);

    // Alineación ABAC de payroll/{run,aguinaldo,validate}: RH permitido, FINANZAS/COMPRAS denegados
    const baseCtx = {
      userId: SELF_ID,
      userRole: "ADMIN" as const,
      userCompanyId: authState.tenantId,
      userBranchId: null,
      ownershipScope: buildOwnershipScope("ADMIN"),
    };
    expect(evaluateAccess("payroll", "create", { ...baseCtx, functionalProfile: "RH" }, { dataClassification: "SENSITIVE" }).allowed).toBe(true);
    expect(evaluateAccess("payroll", "read", { ...baseCtx, functionalProfile: "RH" }, { dataClassification: "SENSITIVE" }).allowed).toBe(true);
    expect(evaluateAccess("payroll", "create", { ...baseCtx, functionalProfile: "FINANZAS" }, { dataClassification: "SENSITIVE" }).allowed).toBe(false);
    expect(evaluateAccess("payroll", "read", { ...baseCtx, functionalProfile: "FINANZAS" }, { dataClassification: "SENSITIVE" }).allowed).toBe(false);
    expect(evaluateAccess("payroll", "create", { ...baseCtx, functionalProfile: "COMPRAS" }, { dataClassification: "SENSITIVE" }).allowed).toBe(false);
  });

  it("FINANZAS, COMPRAS, perfil inválido y perfil null reciben 403 en las 13 rutas de RH (autoservicio propio preservado)", async () => {
    for (const denied of ["FINANZAS", "COMPRAS", "INVALID", null] as const) {
      authState.user.functionalProfile = denied;

      expect((await getVacations(new NextRequest("http://localhost/api/vacations"))).status).toBe(403);
      expect((await approveVacation(new NextRequest("http://localhost/api/vacations/approve", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getVacationHistory(new NextRequest(`http://localhost/api/vacations/history?userId=${OTHER_ID}`))).status).toBe(403);
      expect((await mutateVacationHistory(new NextRequest("http://localhost/api/vacations/history", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getLeaveBalances(new NextRequest(`http://localhost/api/leave/balances?userId=${OTHER_ID}`))).status).toBe(403);
      expect((await setLeaveEntitlement(new NextRequest("http://localhost/api/leave/balances", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await accrueLeave(new NextRequest("http://localhost/api/leave/balances", { method: "PATCH", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await listLeaveRequests(new NextRequest("http://localhost/api/leave/requests"))).status).toBe(403);
      expect((await createLeaveRequest(new NextRequest("http://localhost/api/leave/requests", { method: "POST", body: JSON.stringify({ userId: OTHER_ID }) }))).status).toBe(403);
      expect((await decideLeaveRequest(new NextRequest("http://localhost/api/leave/requests?id=lr-1&action=approve", { method: "PATCH", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await listLeaveTypes(new NextRequest("http://localhost/api/leave/types"))).status).toBe(403);
      expect((await createLeaveType(new NextRequest("http://localhost/api/leave/types", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await updateLeaveType(new NextRequest("http://localhost/api/leave/types?id=lt-1", { method: "PATCH", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await listOvertime(new NextRequest("http://localhost/api/overtime/requests"))).status).toBe(403);
      expect((await approveOvertime(new NextRequest("http://localhost/api/overtime/requests/ot-1/approve", { method: "POST", body: JSON.stringify({}) }), { params: Promise.resolve({ id: "ot-1" }) })).status).toBe(403);
      expect((await rejectOvertime(new NextRequest("http://localhost/api/overtime/requests/ot-1/reject", { method: "POST", body: JSON.stringify({ reason: "X" }) }), { params: Promise.resolve({ id: "ot-1" }) })).status).toBe(403);
      expect((await sendBulkReminders(new NextRequest("http://localhost/api/labor/breaks/send-bulk-reminders", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await sendReminder(new NextRequest("http://localhost/api/labor/breaks/send-reminder", { method: "POST", body: JSON.stringify({ userId: OTHER_ID, phone: "5512345678" }) }))).status).toBe(403);
      expect((await getBreaksStatus(new NextRequest("http://localhost/api/labor/breaks/status"))).status).toBe(403);
      expect(
        (
          await registerEmergencyDeparture(
            new NextRequest("http://localhost/api/labor/emergency-departure", {
              method: "POST",
              body: JSON.stringify({ userId: OTHER_ID, branchId: BRANCH_ID, reason: "Emergencia médica" }),
            }),
          )
        ).status,
      ).toBe(403);
    }

    // Autoservicio propio preservado para FINANZAS/COMPRAS
    authState.user.functionalProfile = "FINANZAS";
    expect((await getVacationHistory(new NextRequest(`http://localhost/api/vacations/history?userId=${SELF_ID}`))).status).toBe(200);
    expect((await getLeaveBalances(new NextRequest(`http://localhost/api/leave/balances?userId=${SELF_ID}`))).status).toBe(200);
    expect((await listLeaveRequests(new NextRequest(`http://localhost/api/leave/requests?userId=${SELF_ID}`))).status).toBe(200);
    expect((await listOvertime(new NextRequest(`http://localhost/api/overtime/requests?userId=${SELF_ID}`))).status).toBe(200);
  });
});
