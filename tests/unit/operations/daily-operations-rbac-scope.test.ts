import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_OTHER = "99999999-9999-4999-8999-999999999999";
const HANDOFF_ID = "33333333-3333-4333-8333-333333333331";
const MEASUREMENT_ID = "44444444-4444-4444-8444-444444444441";
const SESSION_ID = "55555555-5555-4555-8555-555555555551";
const BREAK_ID = "66666666-6666-4666-8666-666666666661";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "user-readonly",
      role: "READONLY",
      branchId: "22222222-2222-4222-8222-222222222221" as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
  listShiftHandoffs: vi.fn(),
  createOrSyncShiftHandoff: vi.fn(),
  acceptShiftHandoff: vi.fn(),
  listOilMeasurements: vi.fn(),
  recordOilMeasurement: vi.fn(),
  markOilMeasurementReplaced: vi.fn(),
  listDeliveryAvailability: vi.fn(),
  recordDeliveryAvailability: vi.fn(),
  shiftSessionsFindFirst: vi.fn(),
  breakLogsFindFirst: vi.fn(),
  breakLogsFindMany: vi.fn(),
  insertReturning: vi.fn(),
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

vi.mock("@/lib/services/shift-handoff-service", () => ({
  listShiftHandoffs: mocks.listShiftHandoffs,
  createOrSyncShiftHandoff: mocks.createOrSyncShiftHandoff,
  acceptShiftHandoff: mocks.acceptShiftHandoff,
}));

vi.mock("@/lib/services/oil-measurement-service", () => ({
  listOilMeasurements: mocks.listOilMeasurements,
  recordOilMeasurement: mocks.recordOilMeasurement,
  markOilMeasurementReplaced: mocks.markOilMeasurementReplaced,
}));

vi.mock("@/lib/services/delivery-availability-service", () => ({
  listDeliveryAvailability: mocks.listDeliveryAvailability,
  recordDeliveryAvailability: mocks.recordDeliveryAvailability,
}));

vi.mock("@/lib/services/operations-whatsapp-alerts", () => ({
  notifyShiftHandoffCreated: vi.fn(),
  notifyOilOutOfRange: vi.fn(),
  notifyDeliveryOutageThreshold: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      shiftSessions: { findFirst: mocks.shiftSessionsFindFirst },
      breakLogs: {
        findFirst: mocks.breakLogsFindFirst,
        findMany: mocks.breakLogsFindMany,
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => []),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: mocks.insertReturning,
      })),
    })),
    transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        update: vi.fn(() => ({
          set: vi.fn(() => ({
            where: vi.fn(() => ({
              returning: vi.fn(async () => [{ id: BREAK_ID }]),
            })),
          })),
        })),
        select: vi.fn(() => ({
          from: vi.fn(() => ({
            where: vi.fn(async () => [{ totalMinutes: 15 }]),
          })),
        })),
      }),
    ),
  },
}));

import {
  GET as getHandoffs,
  POST as postHandoff,
  PATCH as patchHandoff,
} from "@/app/api/operations/shift-handoffs/route";
import {
  GET as getOil,
  POST as postOil,
  PATCH as patchOil,
} from "@/app/api/operations/oil-measurements/route";
import {
  GET as getDelivery,
  POST as postDelivery,
} from "@/app/api/operations/delivery-availability/route";
import {
  GET as getBreaks,
  POST as postBreak,
  PUT as putBreak,
} from "@/app/api/breaks/route";

describe("AF-20 — Daily operations RBAC (READONLY write deny) and branch ownership scope", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = COMPANY_A;
    mocks.auth.user = { id: "user-readonly", role: "READONLY", branchId: BRANCH_A1 };
    mocks.assertBranchOfCompany.mockImplementation(async (_companyId: string, branchId: string) => {
      if (branchId === BRANCH_OTHER) {
        throw ApiError.notFound("Sucursal no encontrada para la empresa.");
      }
    });
    mocks.listShiftHandoffs.mockResolvedValue([]);
    mocks.createOrSyncShiftHandoff.mockResolvedValue({ handoff: { id: HANDOFF_ID }, items: [] });
    mocks.acceptShiftHandoff.mockResolvedValue({ id: HANDOFF_ID });
    mocks.listOilMeasurements.mockResolvedValue([]);
    mocks.recordOilMeasurement.mockResolvedValue({ id: MEASUREMENT_ID, outOfRange: false });
    mocks.markOilMeasurementReplaced.mockResolvedValue({ id: MEASUREMENT_ID });
    mocks.listDeliveryAvailability.mockResolvedValue([]);
    mocks.recordDeliveryAvailability.mockResolvedValue({ record: { id: "rec-1" }, evaluation: {} });
    mocks.shiftSessionsFindFirst.mockResolvedValue({
      id: SESSION_ID,
      userId: "user-emp-1",
      branchId: BRANCH_A1,
      status: "ACTIVE",
    });
    mocks.breakLogsFindFirst.mockResolvedValue({
      id: BREAK_ID,
      sessionId: SESSION_ID,
      type: "STANDARD",
      startTime: new Date("2026-12-20T10:00:00Z"),
      endTime: null,
    });
    mocks.breakLogsFindMany.mockResolvedValue([]);
    mocks.insertReturning.mockResolvedValue([{ id: BREAK_ID }]);
  });

  it("blocks READONLY from creating or accepting shift handoffs", async () => {
    const postRes = await postHandoff(
      new NextRequest("http://localhost/api/operations/shift-handoffs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          handoffKey: "shift-2026-12-20-am",
          outgoingShift: "AM",
          incomingShift: "PM",
          items: [],
        }),
      }),
    );
    expect(postRes.status).toBe(403);
    expect(mocks.createOrSyncShiftHandoff).not.toHaveBeenCalled();

    const patchRes = await patchHandoff(
      new NextRequest("http://localhost/api/operations/shift-handoffs", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          handoffId: HANDOFF_ID,
          branchId: BRANCH_A1,
        }),
      }),
    );
    expect(patchRes.status).toBe(403);
    expect(mocks.acceptShiftHandoff).not.toHaveBeenCalled();
  });

  it("blocks READONLY from recording or replacing fryer oil measurements", async () => {
    const postRes = await postOil(
      new NextRequest("http://localhost/api/operations/oil-measurements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          stationName: "Freidora 1",
          readingValue: 18,
          unit: "TPM_PERCENT",
        }),
      }),
    );
    expect(postRes.status).toBe(403);
    expect(mocks.recordOilMeasurement).not.toHaveBeenCalled();

    const patchRes = await patchOil(
      new NextRequest("http://localhost/api/operations/oil-measurements", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          measurementId: MEASUREMENT_ID,
          branchId: BRANCH_A1,
        }),
      }),
    );
    expect(patchRes.status).toBe(403);
    expect(mocks.markOilMeasurementReplaced).not.toHaveBeenCalled();
  });

  it("blocks READONLY from recording delivery availability changes", async () => {
    const postRes = await postDelivery(
      new NextRequest("http://localhost/api/operations/delivery-availability", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A1,
          channel: "UBER_EATS",
          status: "OFFLINE",
          reason: "Cocina saturada",
        }),
      }),
    );
    expect(postRes.status).toBe(403);
    expect(mocks.recordDeliveryAvailability).not.toHaveBeenCalled();
  });

  it("fails closed on GET when a branch-scoped user has no assigned branch", async () => {
    mocks.auth.user = { id: "user-ger-no-branch", role: "GERENTE", branchId: null };

    const r1 = await getHandoffs(
      new NextRequest(`http://localhost/api/operations/shift-handoffs?branchId=${BRANCH_OTHER}`),
    );
    expect(r1.status).toBe(200);
    expect(mocks.listShiftHandoffs).not.toHaveBeenCalled();

    const r2 = await getOil(
      new NextRequest(`http://localhost/api/operations/oil-measurements?branchId=${BRANCH_OTHER}`),
    );
    expect(r2.status).toBe(200);
    expect(mocks.listOilMeasurements).not.toHaveBeenCalled();

    const r3 = await getDelivery(
      new NextRequest(`http://localhost/api/operations/delivery-availability?branchId=${BRANCH_OTHER}`),
    );
    expect(r3.status).toBe(200);
    expect(mocks.listDeliveryAvailability).not.toHaveBeenCalled();
  });

  it("blocks READONLY from mutating breaks and blocks branch-scoped managers without branchId", async () => {
    const postRes = await postBreak(
      new NextRequest("http://localhost/api/breaks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId: SESSION_ID, type: "STANDARD" }),
      }),
    );
    expect(postRes.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();

    const putRes = await putBreak(
      new NextRequest("http://localhost/api/breaks", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: BREAK_ID, endTime: "2026-12-20T10:20:00.000Z" }),
      }),
    );
    expect(putRes.status).toBe(403);

    mocks.auth.user = { id: "user-ger-no-branch", role: "GERENTE", branchId: null };
    const getRes = await getBreaks(
      new NextRequest(`http://localhost/api/breaks?sessionId=${SESSION_ID}`),
    );
    expect(getRes.status).toBe(403);
    expect(mocks.breakLogsFindMany).not.toHaveBeenCalled();
  });
});
