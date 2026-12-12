/**
 * Puerta 7 (FIN-07.*, INT-02.*, INT-03) — Pruebas V1 (oráculos independientes)
 * y V3 HTTP (`/api/finance/indicators`, `/api/finance/channel-imports`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  computeAverageTicket,
  computeContributionMargin,
  computePrimeCost,
  computeUnitEconomics,
} from "@/lib/services/economic-indicators-service";
import { evaluateCutToDepositChain } from "@/lib/services/channel-import-service";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: { id: "u-admin", role: "ADMIN", branchId: null as string | null },
  },
  importChannelBatch: vi.fn(),
  voidChannelImportBatch: vi.fn(),
  listChannelImportBatches: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/api/with-auth")>(),
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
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

vi.mock("@/lib/services/channel-import-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/channel-import-service")>();
  return {
    ...actual,
    importChannelBatch: mocks.importChannelBatch,
    voidChannelImportBatch: mocks.voidChannelImportBatch,
    listChannelImportBatches: mocks.listChannelImportBatches,
  };
});

import { POST as postIndicators } from "@/app/api/finance/indicators/route";
import {
  GET as getChannelImports,
  POST as postChannelImports,
} from "@/app/api/finance/channel-imports/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";

describe("FIN-07 — Oráculos independientes para ticket, prime-cost, contribución y unit economics (V1 + V3)", () => {
  it("calcula valores exactos en caso normal y declara MISSING_DATA/INVALID_INPUT sin inventar", () => {
    expect(computeAverageTicket({ netSalesCents: 500_000, orderCount: 25, salesProvenance: "MEASURED", coveragePercent: 100 }))
      .toMatchObject({ status: "COMPUTED", value: 20_000, unit: "MXN_CENTS_PER_ORDER" });
    expect(computeAverageTicket({ netSalesCents: 500_000, orderCount: 0 }))
      .toMatchObject({ status: "MISSING_DATA", value: null });
    expect(computeAverageTicket({ netSalesCents: -100, orderCount: 5 }))
      .toMatchObject({ status: "INVALID_INPUT", value: null });

    expect(
      computePrimeCost({
        netSalesCents: 1_000_000,
        foodCostCents: 280_000,
        wasteCents: 20_000,
        laborCostCents: 250_000,
        provenance: "FROZEN_PNL",
        coveragePercent: 100,
      }),
    ).toMatchObject({ status: "COMPUTED", value: 55, secondaryValue: 550_000 });
    expect(computePrimeCost({ netSalesCents: null, foodCostCents: 100, wasteCents: 0, laborCostCents: 100 }))
      .toMatchObject({ status: "MISSING_DATA", value: null });

    expect(
      computeContributionMargin({
        netSalesCents: 1_000_000,
        variableCostsCents: 300_000,
        commissionsCents: 100_000,
      }),
    ).toMatchObject({ status: "COMPUTED", value: 600_000, secondaryValue: 60 });

    expect(
      computeUnitEconomics({
        netSalesCents: 1_000_000,
        orderCount: 100,
        variableCostsCents: 300_000,
        commissionsCents: 100_000,
        fixedCostsCents: 300_000,
      }),
    ).toMatchObject({
      status: "COMPUTED",
      value: { contributionPerOrderCents: 6_000, breakEvenOrders: 50 },
    });
  });

  it("POST /api/finance/indicators expone los 4 indicadores y bloquea EMPLEADO (403)", async () => {
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    const ok = await postIndicators(
      new NextRequest("http://localhost/api/finance/indicators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          netSalesCents: 1_000_000,
          orderCount: 100,
          foodCostCents: 280_000,
          wasteCents: 20_000,
          laborCostCents: 250_000,
          commissionsCents: 100_000,
          fixedCostsCents: 300_000,
          provenance: "FROZEN_PNL",
          coveragePercent: 100,
        }),
      }),
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.data.primeCost.value).toBe(55);
    expect(body.data.unitEconomics.value.breakEvenOrders).toBe(50);

    mocks.auth.user = { id: "u-emp", role: "EMPLEADO", branchId: BRANCH_A };
    const denied = await postIndicators(
      new NextRequest("http://localhost/api/finance/indicators", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(denied.status).toBe(403);
  });
});

describe("INT-02 & INT-03 — Contrato HTTP V3 (/api/finance/channel-imports) y cadena corte→depósito", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    mocks.importChannelBatch.mockResolvedValue({ batch: { id: "b-1", status: "IMPORTED" }, rows: [], created: true });
    mocks.listChannelImportBatches.mockResolvedValue([{ id: "b-1" }]);
  });

  it("acepta las 5 fuentes (pos, uber, rappi, didi, otros) y evalúa corte→mix→settlement→depósito", async () => {
    for (const source of ["pos", "uber", "rappi", "didi", "otros"] as const) {
      const res = await postChannelImports(
        new NextRequest("http://localhost/api/finance/channel-imports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "IMPORT",
            branchId: BRANCH_A,
            source,
            importKey: `${source}:2026-11-28`,
            fileName: `${source}.csv`,
            fileContent: "order,date,sku,qty,gross\n1,2026-11-28,SKU1,1,10000",
            rows: [
              {
                rowNumber: 1,
                externalOrderId: "ord-1",
                businessDate: "2026-11-28",
                externalProductCode: "SKU1",
                quantity: 1,
                grossCents: 10_000,
              },
            ],
          }),
        }),
      );
      expect(res.status).toBe(200);
    }

    const getRes = await getChannelImports(new NextRequest("http://localhost/api/finance/channel-imports"));
    expect(getRes.status).toBe(200);

    // INT-03: conciliado exacto, discrepante y depósito ambiguo
    const okChain = evaluateCutToDepositChain({
      cut: { id: "cut-1", businessDate: "2026-11-28", grossSalesCents: 100_000 },
      mix: { batchId: "mix-1", businessDate: "2026-11-28", grossCents: 100_000, revision: 1 },
      settlement: { id: "set-1", settlementDate: "2026-11-29", grossCents: 100_000, commissionCents: 20_000, netCents: 80_000 },
      candidateDeposits: [{ id: "dep-1", depositDate: "2026-11-30", amountCents: 80_000 }],
    });
    expect(okChain).toMatchObject({ status: "RECONCILED", depositDiffCents: 0, issues: [] });

    const ambig = evaluateCutToDepositChain({
      cut: { id: "cut-1", businessDate: "2026-11-28", grossSalesCents: 100_000 },
      mix: { batchId: "mix-1", businessDate: "2026-11-28", grossCents: 100_000, revision: 1 },
      settlement: { id: "set-1", settlementDate: "2026-11-29", grossCents: 100_000, commissionCents: 20_000, netCents: 80_000 },
      candidateDeposits: [
        { id: "dep-1", depositDate: "2026-11-30", amountCents: 80_000 },
        { id: "dep-2", depositDate: "2026-11-30", amountCents: 80_000 },
      ],
    });
    expect(ambig.status).toBe("AMBIGUOUS_DEPOSIT");

    const disc = evaluateCutToDepositChain({
      cut: { id: "cut-1", businessDate: "2026-11-28", grossSalesCents: 100_000 },
      mix: { batchId: "mix-1", businessDate: "2026-11-28", grossCents: 100_000, revision: 1 },
      settlement: { id: "set-1", settlementDate: "2026-11-29", grossCents: 100_000, commissionCents: 20_000, netCents: 80_000 },
      candidateDeposits: [{ id: "dep-1", depositDate: "2026-11-30", amountCents: 78_500 }],
    });
    expect(disc).toMatchObject({ status: "DISCREPANT", depositDiffCents: -1_500 });
  });
});
