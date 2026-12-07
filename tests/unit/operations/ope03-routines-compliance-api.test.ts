import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-ger",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222" as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
  getToday: vi.fn(),
  selectResults: [] as unknown[][],
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) =>
      handler(req, { auth: mocks.auth }),
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/workflow-today-service", () => ({
  WorkflowTodayService: {
    getToday: mocks.getToday,
  },
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve(mocks.selectResults.shift() ?? []),
      }),
    }),
  },
}));

import { GET } from "@/app/api/operations/routines-compliance/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";

describe("OPE-03 — GET /api/operations/routines-compliance", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.selectResults = [];
    mocks.auth.user = { id: "u-ger", role: "GERENTE", branchId: BRANCH_A };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
  });

  it("falla cerrado cuando un rol acotado no tiene sucursal asignada", async () => {
    mocks.auth.user = { id: "u-ger", role: "GERENTE", branchId: null };
    const res = await GET(new NextRequest("http://localhost/api/operations/routines-compliance"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.summary.total).toBe(0);
    expect(body.data.reviewQueue).toEqual([]);
    expect(mocks.getToday).not.toHaveBeenCalled();
  });

  it("evalúa NOT_EXECUTED, UNVERIFIED (cola de revisión) y COMPLIANT con evaluateOperationalRoutineCompliance", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    mocks.getToday.mockResolvedValue({
      generatedAt: now.toISOString(),
      branches: [
        {
          branchId: BRANCH_A,
          branchName: "Sucursal Roma",
          localDate: "2026-12-07",
          expected: 3,
          done: 2,
          overdue: 0,
          worstState: "PENDIENTE",
          items: [
            {
              scheduleId: "sch-1",
              templateId: "tpl-cocina",
              title: "Apertura Cocina",
              timeOfDay: "08:00",
              shift: "MATUTINO",
              state: "PENDIENTE",
              executionId: null,
              completedAt: null,
              assignee: { name: "Ana", whatsappPhone: null },
            },
            {
              scheduleId: "sch-2",
              templateId: "tpl-salon",
              title: "Checklist Salón",
              timeOfDay: "09:00",
              shift: "MATUTINO",
              state: "HECHO",
              executionId: "exec-unverified",
              completedAt: now.toISOString(),
              assignee: { name: "Luis", whatsappPhone: null },
            },
            {
              scheduleId: "sch-3",
              templateId: "tpl-gerente",
              title: "Recorrido Gerente",
              timeOfDay: "10:00",
              shift: "MATUTINO",
              state: "HECHO",
              executionId: "exec-verified",
              completedAt: now.toISOString(),
              assignee: { name: "Luis", whatsappPhone: null },
            },
          ],
        },
      ],
    });

    // 1st select: workflowInstances; 2nd select: workflowInstanceSteps
    mocks.selectResults = [
      [
        {
          id: "exec-unverified",
          branchId: BRANCH_A,
          status: "COMPLETED",
          assigneeId: "u-luis",
          reviewedBy: null,
          reviewStatus: null,
          completedAt: now,
          score: 95,
        },
        {
          id: "exec-verified",
          branchId: BRANCH_A,
          status: "COMPLETED",
          assigneeId: "u-luis",
          reviewedBy: "u-sup",
          reviewStatus: "APPROVED",
          completedAt: now,
          score: 100,
        },
      ],
      [
        {
          instanceId: "exec-unverified",
          stepId: "s1",
          status: "COMPLETED",
          evidenceUrl: "https://r2.local/p1.jpg",
          type: "PHOTO",
          definition: null,
        },
        {
          instanceId: "exec-verified",
          stepId: "s1",
          status: "COMPLETED",
          evidenceUrl: "https://r2.local/p2.jpg",
          type: "PHOTO",
          definition: null,
        },
      ],
    ];

    const res = await GET(
      new NextRequest(`http://localhost/api/operations/routines-compliance?branchId=${BRANCH_A}`),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.summary).toMatchObject({
      total: 3,
      notExecuted: 1,
      unverified: 1,
      compliant: 1,
    });
    expect(body.data.reviewQueue).toHaveLength(1);
    expect(body.data.reviewQueue[0].executionId).toBe("exec-unverified");
  });
});
