/**
 * INV-05 — Verificación V3 HTTP para captura/lectura de parámetros PAR/min-max
 * por sucursal (`/api/inventory/par-configs`) y reporte PAR con aislamiento
 * multi-tenant (`/api/inventory/reports/par-level`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-gerente",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    },
  },
  listBranchParConfigs: vi.fn(),
  upsertBranchParConfig: vi.fn(),
  getParLevelReport: vi.fn(),
  ownedBranchRows: [{ id: "22222222-2222-4222-8222-222222222222" }] as Array<{ id: string }>,
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth: (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mocks.auth });
      } catch (err: unknown) {
        const e = err as { statusCode?: number; message?: string };
        return new Response(JSON.stringify({ error: e.message ?? "error" }), {
          status: e.statusCode ?? 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    },
}));

vi.mock("@/lib/tenant-context", () => ({
  requireTenant: async () => ({ id: mocks.auth.tenantId }),
  requireAuth: async () => ({ user: mocks.auth.user }),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => mocks.ownedBranchRows,
        }),
      }),
    }),
  },
}));

vi.mock("@/lib/services/branch-par-config-service", () => ({
  listBranchParConfigs: mocks.listBranchParConfigs,
  upsertBranchParConfig: mocks.upsertBranchParConfig,
}));

vi.mock("@/lib/services/inventory-reports-service", () => ({
  InventoryReportsService: {
    getParLevelReport: mocks.getParLevelReport,
  },
}));

import { GET as getParConfigs, PUT as putParConfigs } from "@/app/api/inventory/par-configs/route";
import { GET as getParReport } from "@/app/api/inventory/reports/par-level/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const ITEM_1 = "44444444-4444-4444-8444-444444444444";

describe("INV-05 — Contratos HTTP V3 de PAR/min-max y reporte por sucursal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    mocks.ownedBranchRows = [{ id: BRANCH_A }];
    mocks.listBranchParConfigs.mockResolvedValue([
      { itemId: ITEM_1, branchId: BRANCH_A, minLevel: 10, maxLevel: 30, parLevel: 20 },
    ]);
    mocks.upsertBranchParConfig.mockResolvedValue({
      itemId: ITEM_1,
      branchId: BRANCH_A,
      minLevel: 12,
      maxLevel: 40,
      parLevel: 25,
    });
    mocks.getParLevelReport.mockResolvedValue({
      branchId: BRANCH_A,
      belowParCount: 1,
      rows: [{ itemId: ITEM_1, currentStock: 5, minLevel: 12, parLevel: 25, suggestedOrderQty: 20, status: "BELOW_MIN", configSource: "BRANCH" }],
    });
  });

  it("permite leer y capturar PAR en la propia sucursal del GERENTE y bloquea otra sucursal (403)", async () => {
    const getRes = await getParConfigs(
      new NextRequest(`http://localhost/api/inventory/par-configs?branchId=${BRANCH_A}`),
    );
    expect(getRes.status).toBe(200);
    expect(mocks.listBranchParConfigs).toHaveBeenCalledWith({
      companyId: mocks.auth.tenantId,
      branchId: BRANCH_A,
    });

    const putOk = await putParConfigs(
      new NextRequest("http://localhost/api/inventory/par-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId: BRANCH_A, itemId: ITEM_1, minLevel: 12, maxLevel: 40, parLevel: 25 }),
      }),
    );
    expect(putOk.status).toBe(200);
    expect(mocks.upsertBranchParConfig).toHaveBeenCalledTimes(1);

    // GERENTE intentando escribir en otra sucursal -> 403
    const putForbidden = await putParConfigs(
      new NextRequest("http://localhost/api/inventory/par-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId: BRANCH_B, itemId: ITEM_1, minLevel: 12 }),
      }),
    );
    expect(putForbidden.status).toBe(403);
    expect(mocks.upsertBranchParConfig).toHaveBeenCalledTimes(1);
  });

  it("rechaza roles sin permiso de actualización (READONLY -> 403) y valida payload (400)", async () => {
    mocks.auth.user = { id: "u-ro", role: "READONLY", branchId: BRANCH_A };
    const putDenied = await putParConfigs(
      new NextRequest("http://localhost/api/inventory/par-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId: BRANCH_A, itemId: ITEM_1, minLevel: 5 }),
      }),
    );
    expect(putDenied.status).toBe(403);

    mocks.auth.user = { id: "u-adm", role: "ADMIN", branchId: null };
    const putBad = await putParConfigs(
      new NextRequest("http://localhost/api/inventory/par-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId: BRANCH_A, itemId: ITEM_1, minLevel: -5 }),
      }),
    );
    expect(putBad.status).toBe(400);
  });

  it("GET /api/inventory/reports/par-level verifica pertenencia de sucursal al tenant (404 si ajena)", async () => {
    const okRes = await getParReport(
      new NextRequest(`http://localhost/api/inventory/reports/par-level?branchId=${BRANCH_A}`),
    );
    expect(okRes.status).toBe(200);
    expect(mocks.getParLevelReport).toHaveBeenCalledWith(BRANCH_A, { weeksForAverage: undefined });

    mocks.auth.user = { id: "u-adm", role: "ADMIN", branchId: null };
    mocks.ownedBranchRows = []; // sucursal de otra empresa
    const crossTenantRes = await getParReport(
      new NextRequest(`http://localhost/api/inventory/reports/par-level?branchId=${BRANCH_B}`),
    );
    expect(crossTenantRes.status).toBe(404);
  });
});
