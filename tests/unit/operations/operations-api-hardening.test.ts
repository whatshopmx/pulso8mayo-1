import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-ger-no-branch",
      role: "GERENTE",
      branchId: null as string | null,
    },
  },
  assertBranchOfCompany: vi.fn(),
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

import { GET as getInventoryActivity } from "@/app/api/analytics/inventory/activity/route";
import { GET as getOperationsStats } from "@/app/api/analytics/operations/stats/route";
import { GET as getReportsStats } from "@/app/api/reports/stats/route";
import { GET as getScheduled } from "@/app/api/operations/scheduled/route";

describe("Operations APIs — multi-tenant isolation, branch scope, and stats math", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-ger-no-branch", role: "GERENTE", branchId: null };
  });

  it("all operations/analytics endpoints enforce withTenantAuth, resolveBranchScope, and assertBranchOfCompany", () => {
    const routes = [
      "app/api/analytics/inventory/activity/route.ts",
      "app/api/analytics/operations/stats/route.ts",
      "app/api/reports/stats/route.ts",
      "app/api/operations/scheduled/route.ts",
    ];
    for (const rel of routes) {
      const content = fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
      expect(content, `${rel} must use withTenantAuth`).toContain("withTenantAuth");
      expect(content, `${rel} must call resolveBranchScope`).toContain("resolveBranchScope(");
      expect(content, `${rel} must call assertBranchOfCompany`).toContain("assertBranchOfCompany(");
    }
  });

  it("reports/stats computes completion rate over all created instances and includes OVERDUE workflows", () => {
    const content = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/reports/stats/route.ts"),
      "utf8",
    );
    expect(content).not.toContain("eq(workflowInstances.status, 'COMPLETED'),\n      gte(workflowInstances.completedAt");
    expect(content).toContain("gte(workflowInstances.createdAt, startDate)");
    expect(content).toContain("'OVERDUE'");
  });

  it("operations/scheduled orders upcoming assignments ascending by dueDate", () => {
    const content = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/operations/scheduled/route.ts"),
      "utf8",
    );
    expect(content).toContain("asc(workflowAssignments.dueDate)");
  });

  it("fails closed with empty payloads when a branch-scoped user has no assigned branch", async () => {
    const r1 = await getInventoryActivity(
      new NextRequest("http://localhost/api/analytics/inventory/activity?branchId=all"),
    );
    expect(r1.status).toBe(200);
    const j1 = await r1.json();
    expect(j1.movements).toEqual([]);
    expect(j1.totalMovements).toBe(0);

    const r2 = await getReportsStats(
      new NextRequest("http://localhost/api/reports/stats?branchId=all&days=30"),
    );
    expect(r2.status).toBe(200);
    const j2 = await r2.json();
    expect(j2).toEqual({
      completionRate: [],
      activeWorkflows: [],
      employeeLeaderboard: [],
    });

    const r3 = await getScheduled(
      new NextRequest("http://localhost/api/operations/scheduled?branchId=all"),
    );
    expect(r3.status).toBe(200);
    const j3 = await r3.json();
    expect(j3.data).toEqual([]);

    const r4 = await getOperationsStats(
      new NextRequest("http://localhost/api/analytics/operations/stats?branchId=all"),
    );
    expect(r4.status).toBe(200);
    const j4 = await r4.json();
    expect(j4).toEqual({
      activeWorkflows: [],
      completionRate: [],
      employeeLeaderboard: [],
      inventoryActivityToday: [],
    });
    expect(mocks.assertBranchOfCompany).not.toHaveBeenCalled();
  });

  it("exposes /dashboard/operations in sidebar, surfaces byBranch in TemperatureMonitor, and organizes the 4 ICP tabs cleanly", () => {
    const sidebar = fs.readFileSync(
      path.resolve(process.cwd(), "components/app-sidebar.tsx"),
      "utf8",
    );
    expect(sidebar).toContain('url: "/dashboard/operations"');

    const tempMonitor = fs.readFileSync(
      path.resolve(process.cwd(), "components/dashboard/operations/temperature-monitor.tsx"),
      "utf8",
    );
    expect(tempMonitor).toContain("byBranch");
    expect(tempMonitor).not.toContain("border-l-2");
    expect(tempMonitor).not.toContain("#2563eb");
    expect(tempMonitor).not.toContain("#dc2626");

    const tabs = fs.readFileSync(
      path.resolve(process.cwd(), "components/dashboard/operations/operations-tabs.tsx"),
      "utf8",
    );
    expect(tabs).toContain('value="turno"');
    expect(tabs).toContain('value="handoff"');
    expect(tabs).toContain('value="inocuidad"');
    expect(tabs).toContain('value="delivery"');
    expect(tabs).not.toContain("EmployeeLeaderboard");
    expect(tabs).not.toContain("InventoryActivityFeed");
  });
});
