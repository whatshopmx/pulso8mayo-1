import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { hasPermission, roleIsAtLeast, type Role } from "@/lib/permissions";
import { getRoleScope, resolveResourceScope, type ScopeBranch } from "@/lib/rbac/resource-scope";
import { resolveBranchScope } from "@/lib/branch-scope";
import { ROUTE_PERMISSIONS } from "@/lib/rbac/permissions";

const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  getSession: mockGetSession,
  auth: { api: { getSession: mockGetSession } },
}));

vi.mock("@/lib/services/pnl-cost-center-service", () => ({
  getPnLByCostCenter: vi.fn(async () => ({ period: null, branches: [] })),
}));

vi.mock("@/lib/services/branch-par-config-service", () => ({
  listBranchParConfigs: vi.fn(async () => []),
  upsertBranchParConfig: vi.fn(),
}));

vi.mock("@/lib/services/shift-handoff-service", () => ({
  listShiftHandoffs: vi.fn(async () => []),
  createShiftHandoff: vi.fn(),
}));

import { GET as getCostCenterPnl } from "@/app/api/finance/pnl/cost-centers/route";
import { GET as getParConfigs } from "@/app/api/inventory/par-configs/route";
import { GET as getShiftHandoffs } from "@/app/api/operations/shift-handoffs/route";

function canAccessDashboardPath(role: Role, path: string): boolean {
  const match = ROUTE_PERMISSIONS.find((r) => (r.exact ? path === r.path : path.startsWith(r.path)));
  if (!match) return true;
  return match.allowedRoles.includes(role);
}

describe("PER-01 V3 — Ocho perfiles: capacidades permitidas/denegadas y alcance empresa/sucursal", () => {
  const companyA = "11111111-1111-4111-8111-111111111111";
  const companyB = "99999999-9999-4999-8999-999999999999";
  const branchA1 = "22222222-2222-4222-8222-222222222222";
  const branchA2 = "33333333-3333-4333-8333-333333333333";
  const branchB1 = "44444444-4444-4444-8444-444444444444";

  const catalog: ScopeBranch[] = [
    { id: branchA1, companyId: companyA },
    { id: branchA2, companyId: companyA },
    { id: branchB1, companyId: companyB },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  const profiles: Array<{
    profile: string;
    role: Role;
    branchId: string | null;
    expectedScope: "COMPANY" | "BRANCH" | "OWN";
    allowedResources: Array<[Parameters<typeof hasPermission>[1], Parameters<typeof hasPermission>[2]]>;
    deniedDashboardPaths: string[];
    allowedDashboardPaths: string[];
  }> = [
    {
      profile: "owner",
      role: "OWNER",
      branchId: null,
      expectedScope: "COMPANY",
      allowedResources: [
        ["companies", "manage"],
        ["payroll", "manage"],
        ["accounting", "publish"],
        ["financial-summary", "read"],
      ],
      deniedDashboardPaths: [],
      allowedDashboardPaths: ["/dashboard/executive", "/dashboard/labor/payroll", "/dashboard/company"],
    },
    {
      profile: "operaciones",
      role: "ADMIN",
      branchId: null,
      expectedScope: "COMPANY",
      allowedResources: [
        ["branches", "manage"],
        ["workflows", "manage"],
        ["inventory", "manage"],
        ["exceptions", "manage"],
      ],
      deniedDashboardPaths: [],
      allowedDashboardPaths: ["/dashboard/operations", "/dashboard/inventory", "/dashboard/equipment"],
    },
    {
      profile: "supervisor",
      role: "SUPERVISOR",
      branchId: branchA1,
      expectedScope: "BRANCH",
      allowedResources: [
        ["workflows", "execute"],
        ["incidents", "read"],
      ],
      deniedDashboardPaths: ["/dashboard/executive", "/dashboard/labor/payroll", "/dashboard/company"],
      allowedDashboardPaths: ["/dashboard/operations", "/dashboard/inventory", "/dashboard/compliance"],
    },
    {
      profile: "gerente",
      role: "GERENTE",
      branchId: branchA1,
      expectedScope: "BRANCH",
      allowedResources: [
        ["workflows", "build"],
        ["inventory", "manage"],
        ["incidents", "resolve"],
      ],
      deniedDashboardPaths: ["/dashboard/executive", "/dashboard/labor/payroll", "/dashboard/company"],
      allowedDashboardPaths: ["/dashboard/team", "/dashboard/budgets", "/dashboard/operations"],
    },
    {
      profile: "finanzas",
      role: "ADMIN",
      branchId: null,
      expectedScope: "COMPANY",
      allowedResources: [
        ["financial-summary", "read"],
        ["accounting", "read"],
        ["reports", "export"],
      ],
      deniedDashboardPaths: [],
      allowedDashboardPaths: ["/dashboard/executive", "/dashboard/budgets"],
    },
    {
      profile: "compras",
      role: "ADMIN",
      branchId: null,
      expectedScope: "COMPANY",
      allowedResources: [
        ["inventory", "manage"],
        ["reports", "read"],
      ],
      deniedDashboardPaths: [],
      allowedDashboardPaths: ["/dashboard/inventory", "/dashboard/budgets"],
    },
    {
      profile: "rh",
      role: "ADMIN",
      branchId: null,
      expectedScope: "COMPANY",
      allowedResources: [
        ["payroll", "manage"],
        ["users", "manage"],
      ],
      deniedDashboardPaths: [],
      allowedDashboardPaths: ["/dashboard/labor/payroll", "/dashboard/team", "/dashboard/compliance/payroll"],
    },
    {
      profile: "colaborador",
      role: "EMPLEADO",
      branchId: branchA1,
      expectedScope: "OWN",
      allowedResources: [
        ["profile", "read"],
        ["workflows", "execute"],
      ],
      deniedDashboardPaths: [
        "/dashboard/executive",
        "/dashboard/labor/payroll",
        "/dashboard/company",
        "/dashboard/budgets",
        "/dashboard/inventory",
      ],
      allowedDashboardPaths: ["/dashboard/my-tasks", "/dashboard/execute", "/dashboard/evidence"],
    },
  ];

  it("valida los 8 perfiles en matriz de permisos, rutas de navegación y alcance empresa/sucursal/propio", () => {
    for (const p of profiles) {
      expect(getRoleScope(p.role), `scope of ${p.profile}`).toBe(p.expectedScope);

      for (const [res, act] of p.allowedResources) {
        expect(hasPermission(p.role, res, act), `${p.profile} should have ${res}:${act}`).toBe(true);
      }
      for (const path of p.allowedDashboardPaths) {
        expect(canAccessDashboardPath(p.role, path), `${p.profile} should access ${path}`).toBe(true);
      }
      for (const path of p.deniedDashboardPaths) {
        expect(canAccessDashboardPath(p.role, path), `${p.profile} must be denied ${path}`).toBe(false);
      }

      // Alcance fail-closed ante sucursal de otra empresa
      const foreignScope = resolveResourceScope(
        { userId: `u-${p.profile}`, role: p.role, companyId: companyA, branchId: p.branchId },
        "workflows",
        "execute",
        catalog,
        branchB1
      );
      if (p.expectedScope === "COMPANY") {
        expect(foreignScope.kind).toBe("NONE");
      } else {
        // Roles de sucursal ignoran branchId ajeno y permanecen atados a su sucursal asignada
        expect(foreignScope.kind).toBe(p.expectedScope);
        if ("branchId" in foreignScope) {
          expect(foreignScope.branchId).toBe(branchA1);
        }
      }
    }

    // Fail-closed para GERENTE/SUPERVISOR/EMPLEADO sin branchId asignado
    expect(resolveBranchScope("GERENTE", null, branchA1).kind).toBe("NONE");
    expect(resolveBranchScope("SUPERVISOR", null, branchA1).kind).toBe("NONE");
    expect(resolveBranchScope("EMPLEADO", null, branchA1).kind).toBe("NONE");

    // Jerarquía de aprobación DIRECTOR_OPS solo satisfecha por ADMIN/OWNER/SUPER_ADMIN
    expect(roleIsAtLeast("OWNER", "DIRECTOR_OPS")).toBe(true);
    expect(roleIsAtLeast("ADMIN", "DIRECTOR_OPS")).toBe(true);
    expect(roleIsAtLeast("GERENTE", "DIRECTOR_OPS")).toBe(false);
    expect(roleIsAtLeast("EMPLEADO", "DIRECTOR_OPS")).toBe(false);
    expect(roleIsAtLeast("EMPLEADO", "ROL_INEXISTENTE")).toBe(false);
  });

  it("aplica fronteras HTTP diferenciadas entre OWNER/ADMIN, GERENTE y EMPLEADO", async () => {
    // 1. EMPLEADO (colaborador) denegado en P&L por centro de costo (403)
    mockGetSession.mockResolvedValueOnce({
      user: { id: "u-emp", role: "EMPLEADO", companyId: companyA, branchId: branchA1, email: "emp@a.test" },
    });
    const rEmpPnl = await getCostCenterPnl(new NextRequest("http://localhost:3000/api/finance/pnl/cost-centers"));
    expect(rEmpPnl.status).toBe(403);

    // 2. OWNER autorizado en P&L por centro de costo (200)
    mockGetSession.mockResolvedValueOnce({
      user: { id: "u-own", role: "OWNER", companyId: companyA, branchId: null, email: "own@a.test" },
    });
    const rOwnPnl = await getCostCenterPnl(new NextRequest("http://localhost:3000/api/finance/pnl/cost-centers"));
    expect(rOwnPnl.status).toBe(200);

    // 3. GERENTE autorizado en par-configs y shift-handoffs de su sucursal (200)
    mockGetSession.mockResolvedValueOnce({
      user: { id: "u-ger", role: "GERENTE", companyId: companyA, branchId: branchA1, email: "ger@a.test" },
    });
    const rGerPar = await getParConfigs(new NextRequest(`http://localhost:3000/api/inventory/par-configs?branchId=${branchA1}`));
    expect(rGerPar.status).toBe(200);

    mockGetSession.mockResolvedValueOnce({
      user: { id: "u-ger", role: "GERENTE", companyId: companyA, branchId: branchA1, email: "ger@a.test" },
    });
    const rGerHandoff = await getShiftHandoffs(new NextRequest(`http://localhost:3000/api/operations/shift-handoffs?branchId=${branchA1}`));
    expect(rGerHandoff.status).toBe(200);
  });
});
