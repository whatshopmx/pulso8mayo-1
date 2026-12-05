import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authState = {
  user: {
    id: "u-1",
    role: "ADMIN" as const,
    companyId: "11111111-1111-4111-8111-111111111111",
    branchId: null as string | null,
    email: "actor@example.invalid",
    name: "Actor",
    functionalProfile: "FINANZAS" as string | null | undefined,
  },
  tenantId: "11111111-1111-4111-8111-111111111111",
  branchId: null as string | null,
};

vi.mock("@/lib/api/with-auth", async () => {
  const { ApiHandler } = await import("@/lib/api/response");
  return {
    requireTenantAuth: vi.fn(async () => authState),
    withTenantAuth: (handler: (req: NextRequest, ctx: { auth: typeof authState }) => Promise<Response>) =>
      async (req: NextRequest) => {
        try {
          return await handler(req, { auth: authState });
        } catch (error) {
          return ApiHandler.error(error);
        }
      },
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: () => ({
        where: () => ({ orderBy: async () => [] }),
      }),
    })),
    insert: vi.fn(() => ({
      values: () => ({
        returning: async () => [{ id: "cc-1", code: "CC-OPS", name: "Operación" }],
      }),
    })),
  },
}));

vi.mock("@/lib/services/payment-request-service", () => ({
  listPaymentRequests: vi.fn(async () => []),
  createOrGetPaymentRequest: vi.fn(async () => ({ request: { id: "pr-1" }, created: true })),
  approvePaymentRequest: vi.fn(async () => ({ id: "pr-1", status: "APPROVED" })),
  recordPaymentRequestExecution: vi.fn(async () => ({ id: "pr-1", status: "PAID" })),
}));

vi.mock("@/lib/services/cost-center-service", () => ({
  seedStandardQSRCostCenters: vi.fn(async () => []),
}));

vi.mock("@/lib/services/pnl-cost-center-service", () => ({
  getPnLByCostCenter: vi.fn(async () => ({ period: null, branches: [] })),
}));

vi.mock("@/lib/services/frozen-pnl-service", () => ({
  readFrozenPeriodPnL: vi.fn(async () => null),
}));

vi.mock("@/lib/services/financial-period-service", () => ({
  listFinancialPeriods: vi.fn(async () => []),
  closeFinancialPeriod: vi.fn(async () => ({ id: "p-1", status: "CLOSED" })),
  reopenFinancialPeriod: vi.fn(async () => ({ id: "p-1", status: "OPEN" })),
}));

vi.mock("@/lib/services/accounting/expense-adapter", () => ({
  isAccountingPostingEnabled: vi.fn(() => false),
}));

vi.mock("@/lib/services/accounting/close-service", () => ({
  closeAccountingPeriod: vi.fn(),
  getPeriodCloseBlockers: vi.fn(),
  listPeriodCloseVersions: vi.fn(),
  reopenAccountingPeriod: vi.fn(),
}));

import { GET as listPaymentRequests, POST as operatePaymentRequest } from "@/app/api/finance/payment-requests/route";
import { GET as listCostCenters, POST as createCostCenter } from "@/app/api/cost-centers/route";
import { GET as getCostCenterPnL } from "@/app/api/finance/pnl/cost-centers/route";
import { GET as getFrozenPnL } from "@/app/api/finance/pnl/frozen/route";
import { GET as listPeriods, POST as closePeriod } from "@/app/api/finance/periods/route";

const REQ_ID = "22222222-2222-4222-8222-222222222222";

describe("CF-05.g5 — payment-requests, cost-centers, pnl/cost-centers, pnl/frozen y periods", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user.functionalProfile = "FINANZAS";
  });

  it("FINANZAS puede operar las 5 rutas; COMPRAS solo lee cost-centers (403 en el resto) y RH recibe 403 en todas", async () => {
    // FINANZAS: permitido en todas
    expect((await listPaymentRequests(new NextRequest("http://localhost/api/finance/payment-requests"))).status).toBe(200);
    expect(
      (
        await operatePaymentRequest(
          new NextRequest("http://localhost/api/finance/payment-requests", {
            method: "POST",
            body: JSON.stringify({
              action: "CREATE",
              obligationType: "EXPENSE",
              obligationId: "exp-1",
              description: "Pago luz",
              totalAmountCents: 100000,
            }),
          }),
        )
      ).status,
    ).toBe(200);
    expect((await listCostCenters(new NextRequest("http://localhost/api/cost-centers"))).status).toBe(200);
    expect(
      (
        await createCostCenter(
          new NextRequest("http://localhost/api/cost-centers", {
            method: "POST",
            body: JSON.stringify({ code: "CC-OPS", name: "Operación" }),
          }),
        )
      ).status,
    ).toBe(201);
    expect((await getCostCenterPnL(new NextRequest("http://localhost/api/finance/pnl/cost-centers"))).status).toBe(200);
    expect((await getFrozenPnL(new NextRequest("http://localhost/api/finance/pnl/frozen?year=2026&month=11"))).status).toBe(200);
    expect((await listPeriods(new NextRequest("http://localhost/api/finance/periods?year=2026"))).status).toBe(200);
    expect(
      (
        await closePeriod(
          new NextRequest("http://localhost/api/finance/periods", {
            method: "POST",
            body: JSON.stringify({ year: 2026, month: 11, action: "CLOSE" }),
          }),
        )
      ).status,
    ).toBe(200);

    // COMPRAS: lectura de cost-centers permitida (200), creación y todo lo demás 403
    authState.user.functionalProfile = "COMPRAS";
    expect((await listCostCenters(new NextRequest("http://localhost/api/cost-centers"))).status).toBe(200);
    expect(
      (
        await createCostCenter(
          new NextRequest("http://localhost/api/cost-centers", {
            method: "POST",
            body: JSON.stringify({ code: "CC-X", name: "Bloqueado" }),
          }),
        )
      ).status,
    ).toBe(403);
    expect((await listPaymentRequests(new NextRequest("http://localhost/api/finance/payment-requests"))).status).toBe(403);
    expect(
      (
        await operatePaymentRequest(
          new NextRequest("http://localhost/api/finance/payment-requests", {
            method: "POST",
            body: JSON.stringify({ action: "APPROVE", requestId: REQ_ID }),
          }),
        )
      ).status,
    ).toBe(403);
    expect((await getCostCenterPnL(new NextRequest("http://localhost/api/finance/pnl/cost-centers"))).status).toBe(403);
    expect((await getFrozenPnL(new NextRequest("http://localhost/api/finance/pnl/frozen?year=2026&month=11"))).status).toBe(403);
    expect((await listPeriods(new NextRequest("http://localhost/api/finance/periods?year=2026"))).status).toBe(403);
    expect(
      (
        await closePeriod(
          new NextRequest("http://localhost/api/finance/periods", {
            method: "POST",
            body: JSON.stringify({ year: 2026, month: 11, action: "CLOSE" }),
          }),
        )
      ).status,
    ).toBe(403);

    // RH e inválidos: 403 en absolutamente todas (incluido cost-centers)
    for (const denied of ["RH", "INVALID", null] as const) {
      authState.user.functionalProfile = denied;
      expect((await listCostCenters(new NextRequest("http://localhost/api/cost-centers"))).status).toBe(403);
      expect((await listPaymentRequests(new NextRequest("http://localhost/api/finance/payment-requests"))).status).toBe(403);
      expect((await getCostCenterPnL(new NextRequest("http://localhost/api/finance/pnl/cost-centers"))).status).toBe(403);
      expect((await getFrozenPnL(new NextRequest("http://localhost/api/finance/pnl/frozen?year=2026&month=11"))).status).toBe(403);
      expect((await listPeriods(new NextRequest("http://localhost/api/finance/periods?year=2026"))).status).toBe(403);
      expect(
        (
          await closePeriod(
            new NextRequest("http://localhost/api/finance/periods", {
              method: "POST",
              body: JSON.stringify({ year: 2026, month: 11, action: "CLOSE" }),
            }),
          )
        ).status,
      ).toBe(403);
    }
  });
});
