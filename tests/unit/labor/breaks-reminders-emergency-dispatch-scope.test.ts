import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_A2 = "22222222-2222-4222-8222-222222222222";
const BRANCH_OTHER_COMPANY = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "user-ger-1",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222221" as string | null,
      companyId: "11111111-1111-4111-8111-111111111111" as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
  shiftSessionsFindFirst: vi.fn(),
  shiftSessionsFindMany: vi.fn(),
  usersFindFirst: vi.fn(),
  sendNotification: vi.fn(),
  insertValues: vi.fn(),
  registerEmergencyDeparture: vi.fn(),
  enqueueNotification: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: vi.fn(async () => mocks.auth),
  assertFunctionalPermission: vi.fn(),
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: vi.fn(async () => ({ user: mocks.auth.user })),
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: {
    sendNotification: mocks.sendNotification,
  },
}));

vi.mock("@/lib/services/shift-service", () => ({
  ShiftService: {
    registerEmergencyDeparture: mocks.registerEmergencyDeparture,
  },
}));

vi.mock("@/lib/notifications/notification-queue", () => ({
  NotificationQueue: {
    enqueue: mocks.enqueueNotification,
    getStatus: vi.fn(async () => ({ ok: true })),
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      shiftSessions: {
        findFirst: mocks.shiftSessionsFindFirst,
        findMany: mocks.shiftSessionsFindMany,
      },
      users: {
        findFirst: mocks.usersFindFirst,
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => []),
      })),
    })),
    insert: vi.fn(() => ({
      values: mocks.insertValues,
    })),
  },
}));

import { POST as sendReminder } from "@/app/api/labor/breaks/send-reminder/route";
import { POST as sendBulkReminders } from "@/app/api/labor/breaks/send-bulk-reminders/route";
import { POST as emergencyDeparture } from "@/app/api/labor/emergency-departure/route";
import { POST as dispatchNotification } from "@/app/api/notifications/dispatch/route";

describe("AF-23 — M06 closure: break reminders, emergency departure, and notification dispatch isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = COMPANY_A;
    mocks.auth.user = {
      id: "user-ger-1",
      role: "GERENTE",
      branchId: BRANCH_A1,
      companyId: COMPANY_A,
    };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.shiftSessionsFindFirst.mockResolvedValue({
      id: "sess-1",
      userId: "emp-other-branch",
      branchId: BRANCH_A2,
      status: "ACTIVE",
      totalWorkMinutes: 310,
    });
    mocks.shiftSessionsFindMany.mockResolvedValue([
      {
        id: "sess-1",
        userId: "emp-1",
        branchId: BRANCH_OTHER_COMPANY,
        status: "ACTIVE",
        totalWorkMinutes: 300,
        totalBreakMinutes: 0,
      },
    ]);
    mocks.usersFindFirst.mockResolvedValue({ id: "emp-1", name: "Empleado 1" });
    mocks.sendNotification.mockResolvedValue(undefined);
    mocks.insertValues.mockResolvedValue(undefined);
    mocks.registerEmergencyDeparture.mockResolvedValue({ id: "dep-1" });
    mocks.enqueueNotification.mockResolvedValue("notif-1");
  });

  it("blocks send-reminder when active session belongs to another branch", async () => {
    const res = await sendReminder(
      new NextRequest("http://localhost/api/labor/breaks/send-reminder", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: "emp-other-branch", phone: "+5215512345678" }),
      }),
    );

    expect(res.status).toBe(403);
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("blocks send-bulk-reminders for foreign branch and fails closed when manager has no branch", async () => {
    // Manager with no assigned branch gets 0 reminders without querying global sessions
    mocks.auth.user = { id: "user-ger-null", role: "GERENTE", branchId: null, companyId: COMPANY_A };
    const noneRes = await sendBulkReminders(
      new NextRequest("http://localhost/api/labor/breaks/send-bulk-reminders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ branchId: "all" }),
      }),
    );
    expect(noneRes.status).toBe(200);
    const noneJson = await noneRes.json();
    expect(noneJson.remindedCount).toBe(0);
    expect(mocks.shiftSessionsFindMany).not.toHaveBeenCalled();

    // Admin passing foreign company branch gets 404 via assertBranchOfCompany
    mocks.auth.user = { id: "user-admin", role: "ADMIN", branchId: null, companyId: COMPANY_A };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignRes = await sendBulkReminders(
      new NextRequest("http://localhost/api/labor/breaks/send-bulk-reminders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ branchId: BRANCH_OTHER_COMPANY }),
      }),
    );
    expect(foreignRes.status).toBe(404);
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("blocks READONLY and cross-branch managers on emergency-departure", async () => {
    mocks.auth.user = { id: "user-ro", role: "READONLY", branchId: BRANCH_A1, companyId: COMPANY_A };
    const roRes = await emergencyDeparture(
      new NextRequest("http://localhost/api/labor/emergency-departure", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: "user-ro",
          branchId: BRANCH_A1,
          reason: "Emergencia familiar",
        }),
      }),
    );
    expect(roRes.status).toBe(403);
    expect(mocks.registerEmergencyDeparture).not.toHaveBeenCalled();

    mocks.auth.user = { id: "user-ger-1", role: "GERENTE", branchId: BRANCH_A1, companyId: COMPANY_A };
    const crossBranchRes = await emergencyDeparture(
      new NextRequest("http://localhost/api/labor/emergency-departure", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: "emp-other",
          branchId: BRANCH_A2,
          reason: "Emergencia médica",
        }),
      }),
    );
    expect(crossBranchRes.status).toBe(403);
    expect(mocks.registerEmergencyDeparture).not.toHaveBeenCalled();
  });

  it("blocks notifications/dispatch when target user does not belong to actor company", async () => {
    mocks.auth.user = { id: "user-admin", role: "ADMIN", branchId: null, companyId: COMPANY_A };
    mocks.usersFindFirst.mockResolvedValueOnce(null);

    const res = await dispatchNotification(
      new NextRequest("http://localhost/api/notifications/dispatch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: "foreign-user-id",
          title: "Alerta",
          message: "Mensaje",
          eventType: "shift_reminder",
        }),
      }),
    );

    expect(res.status).toBe(404);
    expect(mocks.enqueueNotification).not.toHaveBeenCalled();
  });
});
