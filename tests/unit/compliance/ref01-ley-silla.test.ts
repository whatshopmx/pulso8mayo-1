import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requirePermissionApiMock = vi.fn();
const state = vi.hoisted(() => ({
  branches: [] as Array<{ id: string }>,
  assessments: [] as Record<string, unknown>[],
  auditLogs: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: (...args: unknown[]) => requirePermissionApiMock(...args),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const tableName = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
          if (String(tableName).includes("ley_silla")) {
            return {
              orderBy: async () => state.assessments,
            };
          }
          return {
            limit: async () => state.branches,
          };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        const tableName = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
        if (String(tableName).includes("config_change_logs")) {
          state.auditLogs.push(vals);
          return Promise.resolve();
        }
        const saved = { id: "ls-1", evaluatedAt: new Date(), ...vals };
        state.assessments.push(saved);
        return {
          returning: async () => [saved],
        };
      },
    }),
  },
}));

import { GET, POST } from "@/app/api/compliance/ley-silla/route";

const BRANCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRANCH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("REF-01 — Ley Silla persistencia, API y alcance multi-tenant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.branches = [{ id: BRANCH_A }];
    state.assessments = [];
    state.auditLogs = [];
    requirePermissionApiMock.mockResolvedValue({
      ctx: {
        userId: "admin-1",
        userRole: "ADMIN",
        userCompanyId: "comp-1",
        userBranchId: null,
      },
    });
  });

  it("POST evalúa y guarda un puesto NON_COMPLIANT con violaciones, fuente legal y auditoría", async () => {
    const res = await POST(
      new NextRequest("http://localhost:3000/api/compliance/ley-silla", {
        method: "POST",
        body: JSON.stringify({
          branchId: BRANCH_A,
          jobRole: "Cajero",
          standingRiskType: "PROLONGADA",
          hoursStandingPerShift: 8,
          hasBackrestChair: false,
          seatLocation: "REST_ROOM",
          ritPausesConfigured: false,
          pauseIntervalMinutes: 180,
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.isCompliant).toBe(false);
    expect(body.data.status).toBe("NON_COMPLIANT");
    expect(body.data.violations.length).toBeGreaterThanOrEqual(2);
    expect(body.data.legalBasis).toContain("Ley Silla");
    expect(state.auditLogs).toHaveLength(1);

    const listRes = await GET(
      new NextRequest(`http://localhost:3000/api/compliance/ley-silla?branchId=${BRANCH_A}`),
    );
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json();
    expect(listBody.data.assessments).toHaveLength(1);
    expect(listBody.data.summary.nonCompliantCount).toBe(1);
  });

  it("POST rechaza con 403 cuando un GERENTE intenta evaluar otra sucursal", async () => {
    requirePermissionApiMock.mockResolvedValue({
      ctx: {
        userId: "ger-1",
        userRole: "GERENTE",
        userCompanyId: "comp-1",
        userBranchId: BRANCH_A,
      },
    });

    const res = await POST(
      new NextRequest("http://localhost:3000/api/compliance/ley-silla", {
        method: "POST",
        body: JSON.stringify({
          branchId: BRANCH_B,
          jobRole: "Mesero",
          standingRiskType: "DINAMICA",
          hoursStandingPerShift: 6,
          hasBackrestChair: true,
          seatLocation: "ADJACENT_ZONE",
          ritPausesConfigured: true,
          pauseIntervalMinutes: 90,
        }),
      }),
    );
    expect(res.status).toBe(403);
    expect(state.assessments).toHaveLength(0);
  });

  it("POST rechaza con 404 una sucursal de otra empresa (cross-tenant)", async () => {
    state.branches = [];
    const res = await POST(
      new NextRequest("http://localhost:3000/api/compliance/ley-silla", {
        method: "POST",
        body: JSON.stringify({
          branchId: BRANCH_B,
          jobRole: "Cocinero",
          standingRiskType: "DINAMICA",
          hoursStandingPerShift: 6,
          hasBackrestChair: true,
          seatLocation: "ADJACENT_ZONE",
          ritPausesConfigured: true,
          pauseIntervalMinutes: 90,
        }),
      }),
    );
    expect(res.status).toBe(404);
    expect(state.assessments).toHaveLength(0);
  });
});
