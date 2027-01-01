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
  getParLevelReport: vi.fn(),
  upsertBranchParConfig: vi.fn(),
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

vi.mock("@/lib/services/inventory-reports-service", () => ({
  InventoryReportsService: {
    getParLevelReport: mocks.getParLevelReport,
  },
}));

vi.mock("@/lib/services/branch-par-config-service", () => ({
  upsertBranchParConfig: mocks.upsertBranchParConfig,
}));

import { POST as postRecalculate } from "@/app/api/inventory/par-configs/recalculate/route";
import { PUT as putParConfigs } from "@/app/api/inventory/par-configs/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const ITEM_1 = "44444444-4444-4444-8444-444444444444";
const ITEM_2 = "55555555-5555-4555-8555-555555555555";

function makeReport() {
  return {
    branchId: BRANCH_A,
    belowParCount: 1,
    rows: [
      {
        itemId: ITEM_1,
        itemName: "Pollo",
        unit: "KG",
        currentStock: 5,
        minLevel: 0,
        maxLevel: 90,
        avgWeeklyUsage: 70,
        avgDailyDemand: 10,
        safetyStockQty: 5,
        reorderPoint: 35,
        targetCoverDays: 7,
        recommendedParLevel: 75,
        parDelta: 15,
        parBasis: "COVERAGE",
        recalcSuggested: true,
        parLevel: 60,
        suggestedOrderQty: 55,
        status: "BELOW_PAR",
        configSource: "BRANCH",
      },
      {
        itemId: ITEM_2,
        itemName: "Queso",
        unit: "KG",
        currentStock: 5,
        minLevel: 0,
        maxLevel: 40,
        avgWeeklyUsage: 0,
        avgDailyDemand: 0,
        safetyStockQty: 0,
        reorderPoint: 0,
        targetCoverDays: 7,
        recommendedParLevel: 20,
        parDelta: 0,
        parBasis: "COVERAGE",
        recalcSuggested: false,
        parLevel: 20,
        suggestedOrderQty: 15,
        status: "BELOW_PAR",
        configSource: "BRANCH",
      },
    ],
  };
}

function post(body: unknown) {
  return postRecalculate(
    new NextRequest("http://localhost/api/inventory/par-configs/recalculate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("INV-CTL-05: POST /api/inventory/par-configs/recalculate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    mocks.ownedBranchRows = [{ id: BRANCH_A }];
    mocks.getParLevelReport.mockResolvedValue(makeReport());
    mocks.upsertBranchParConfig.mockImplementation(async (args: { parLevel: number }) => ({
      parLevel: args.parLevel,
    }));
  });

  it("preview por defecto no escribe y devuelve filas con par recomendado y delta", async () => {
    const res = await post({ branchId: BRANCH_A });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { apply: boolean; rows: Array<Record<string, unknown>> } };
    expect(body.data.apply).toBe(false);
    expect(mocks.upsertBranchParConfig).not.toHaveBeenCalled();
    const row = body.data.rows.find((r) => r.itemId === ITEM_1)!;
    expect(row).toMatchObject({
      itemId: ITEM_1,
      parLevel: 60,
      recommendedParLevel: 75,
      parDelta: 15,
      recalcSuggested: true,
    });
  });

  it("apply true actualiza sólo filas con recalcSuggested si se omite itemIds", async () => {
    const res = await post({ branchId: BRANCH_A, apply: true });
    expect(res.status).toBe(200);
    expect(mocks.upsertBranchParConfig).toHaveBeenCalledTimes(1);
    expect(mocks.upsertBranchParConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: mocks.auth.tenantId,
        branchId: BRANCH_A,
        itemId: ITEM_1,
        parLevel: 75,
        preserveOmitted: true,
        actorId: "u-gerente",
      }),
    );
    const body = (await res.json()) as {
      data: { appliedRows: Array<{ itemId: string; parLevel: number }> };
    };
    expect(body.data.appliedRows).toEqual([
      expect.objectContaining({ itemId: ITEM_1, parLevel: 75 }),
    ]);
  });

  it("apply true con itemIds actualiza sólo los ítems indicados", async () => {
    const res = await post({ branchId: BRANCH_A, apply: true, itemIds: [ITEM_2] });
    expect(res.status).toBe(200);
    expect(mocks.upsertBranchParConfig).toHaveBeenCalledTimes(1);
    expect(mocks.upsertBranchParConfig).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: ITEM_2, parLevel: 20 }),
    );
  });

  it("valida permiso, alcance de sucursal y tenant", async () => {
    mocks.auth.user = { id: "u-ro", role: "READONLY", branchId: BRANCH_A };
    expect((await post({ branchId: BRANCH_A })).status).toBe(403);

    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    expect((await post({ branchId: BRANCH_B })).status).toBe(403);

    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    mocks.ownedBranchRows = [];
    expect((await post({ branchId: BRANCH_B })).status).toBe(404);
  });

  it("PUT /api/inventory/par-configs valida targetCoverDays 1..365", async () => {
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    const res = await putParConfigs(
      new NextRequest("http://localhost/api/inventory/par-configs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          itemId: ITEM_1,
          minLevel: 0,
          targetCoverDays: 0,
        }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
