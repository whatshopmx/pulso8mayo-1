import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const CRITERIA_ID = "33333333-3333-4333-8333-333333333331";
const GOAL_ID = "44444444-4444-4444-8444-444444444441";
const REVIEW_ID = "55555555-5555-4555-8555-555555555551";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "user-emp",
      role: "EMPLEADO",
      branchId: "22222222-2222-4222-8222-222222222221" as string | null,
    },
  },
  insertReturning: vi.fn(),
  updateReturning: vi.fn(),
  deleteReturning: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) =>
      handler(req, { auth: mocks.auth }),
}));

vi.mock("@/lib/services/notification-service", () => ({
  NotificationService: { send: vi.fn() },
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => {
      const chain = {
        from: vi.fn(() => chain),
        leftJoin: vi.fn(() => chain),
        where: vi.fn(() => chain),
        groupBy: vi.fn(() => chain),
        orderBy: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        offset: vi.fn(() => chain),
        then: (resolve: (v: unknown) => void) => resolve([{ total: 0, count: 0 }]),
      };
      return chain;
    }),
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
    delete: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: mocks.deleteReturning,
      })),
    })),
  },
}));

import {
  POST as postCriteria,
  PATCH as patchCriteria,
  DELETE as deleteCriteria,
} from "@/app/api/performance/criteria/route";
import { GET as getPerfStats } from "@/app/api/performance/stats/route";
import {
  POST as postGoal,
  DELETE as deleteGoal,
} from "@/app/api/performance/goals/route";
import {
  POST as postReview,
  PATCH as patchReview,
} from "@/app/api/performance/reviews/route";

describe("AF-34 — M09 performance RBAC and IDOR guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = COMPANY_A;
    mocks.auth.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    mocks.insertReturning.mockResolvedValue([{ id: CRITERIA_ID }]);
    mocks.updateReturning.mockResolvedValue([{ id: CRITERIA_ID }]);
    mocks.deleteReturning.mockResolvedValue([{ id: CRITERIA_ID }]);
  });

  it("blocks EMPLEADO and READONLY from mutating performance criteria", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.auth.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const postRes = await postCriteria(
        new NextRequest("http://localhost/api/performance/criteria", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Puntualidad", category: "SOFT_SKILLS", weight: 5 }),
        }),
      );
      expect(postRes.status).toBe(403);

      const patchRes = await patchCriteria(
        new NextRequest(`http://localhost/api/performance/criteria?id=${CRITERIA_ID}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Editado" }),
        }),
      );
      expect(patchRes.status).toBe(403);

      const delRes = await deleteCriteria(
        new NextRequest(`http://localhost/api/performance/criteria?id=${CRITERIA_ID}`, {
          method: "DELETE",
        }),
      );
      expect(delRes.status).toBe(403);
    }
    expect(mocks.insertReturning).not.toHaveBeenCalled();
    expect(mocks.updateReturning).not.toHaveBeenCalled();
    expect(mocks.deleteReturning).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO from querying global or other employee performance stats", async () => {
    const globalRes = await getPerfStats(
      new NextRequest("http://localhost/api/performance/stats"),
    );
    expect(globalRes.status).toBe(403);

    const otherRes = await getPerfStats(
      new NextRequest("http://localhost/api/performance/stats?userId=other-user"),
    );
    expect(otherRes.status).toBe(403);
  });

  it("blocks READONLY from creating or deleting performance goals", async () => {
    mocks.auth.user = { id: "user-ro", role: "READONLY", branchId: BRANCH_A1 };
    const postRes = await postGoal(
      new NextRequest("http://localhost/api/performance/goals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "Meta 1" }),
      }),
    );
    expect(postRes.status).toBe(403);

    const delRes = await deleteGoal(
      new NextRequest(`http://localhost/api/performance/goals?id=${GOAL_ID}`, {
        method: "DELETE",
      }),
    );
    expect(delRes.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();
    expect(mocks.deleteReturning).not.toHaveBeenCalled();
  });

  it("blocks READONLY from mutating reviews and blocks EMPLEADO from creating manager reviews", async () => {
    mocks.auth.user = { id: "user-ro", role: "READONLY", branchId: BRANCH_A1 };
    const roPost = await postReview(
      new NextRequest("http://localhost/api/performance/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: "other-user",
          reviewType: "MANAGER",
          reviewPeriod: "2026-Q4",
        }),
      }),
    );
    expect(roPost.status).toBe(403);

    const roPatch = await patchReview(
      new NextRequest(`http://localhost/api/performance/reviews?id=${REVIEW_ID}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "COMPLETED" }),
      }),
    );
    expect(roPatch.status).toBe(403);

    mocks.auth.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    const empMgrPost = await postReview(
      new NextRequest("http://localhost/api/performance/reviews", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          userId: "other-user",
          reviewType: "MANAGER",
          reviewPeriod: "2026-Q4",
        }),
      }),
    );
    expect(empMgrPost.status).toBe(403);
    expect(mocks.insertReturning).not.toHaveBeenCalled();
    expect(mocks.updateReturning).not.toHaveBeenCalled();
  });
});
