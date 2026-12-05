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
  const actual = await vi.importActual<typeof import("@/lib/api/with-auth")>("@/lib/api/with-auth");
  const { ApiHandler } = await import("@/lib/api/response");
  const wrap =
    (handler: (req: NextRequest, ctx: { auth: typeof authState; params?: Promise<Record<string, string>> }) => Promise<Response>) =>
    async (req: NextRequest, ctx?: { params?: Promise<Record<string, string>> }) => {
      try {
        return await handler(req, { ...ctx, auth: authState });
      } catch (error) {
        return ApiHandler.error(error);
      }
    };
  return {
    assertFunctionalPermission: actual.assertFunctionalPermission,
    requireTenantAuth: vi.fn(async () => authState),
    withTenantAuth: wrap,
    withRoleAuth: (_roles: string[], handler: (req: NextRequest, ctx: { auth: typeof authState }) => Promise<Response>) =>
      wrap(handler),
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: () => ({
        where: () => {
          const rows: unknown[] = [];
          return Object.assign(Promise.resolve(rows), {
            limit: async () => rows,
            orderBy: async () => rows,
          });
        },
      }),
    })),
  },
}));

vi.mock("@/lib/services/payee-service", () => ({
  listPayees: vi.fn(async () => []),
  createPayee: vi.fn(async () => ({ id: "p-1", name: "CFE" })),
  updatePayee: vi.fn(async () => ({ id: "p-1", name: "CFE" })),
  deactivatePayee: vi.fn(async () => ({ id: "p-1" })),
}));

vi.mock("@/lib/services/payee-finance-service", () => ({
  getPayeeFinance: vi.fn(async () => ({ id: "p-1" })),
  createPayeeFinanceEntry: vi.fn(async () => ({ id: "pf-1" })),
}));

vi.mock("@/lib/services/expense-invoice-service", () => ({
  confirmExpenseInvoice: vi.fn(async () => ({ expenseId: "e-1" })),
  previewExpenseInvoice: vi.fn(async () => ({ valid: true })),
}));

vi.mock("@/lib/services/unified-approval-inbox-service", () => ({
  listUnifiedApprovalInbox: vi.fn(async () => ({ items: [], counts: { total: 0 } })),
}));

vi.mock("@/lib/services/aggregator-settlement-service", () => ({
  getAggregatorSettlements: vi.fn(async () => []),
  createAndReconcileAggregatorSettlement: vi.fn(async () => ({ id: "s-1" })),
}));

vi.mock("@/lib/services/cash-flow-service", () => ({
  saveCashFlowAssumption: vi.fn(async () => undefined),
}));

vi.mock("@/lib/services/channel-import-service", () => ({
  listChannelImportBatches: vi.fn(async () => []),
  importChannelBatch: vi.fn(async () => ({ batchId: "b-1" })),
  voidChannelImportBatch: vi.fn(async () => ({ id: "b-1", status: "VOIDED" })),
}));

vi.mock("@/lib/services/commission-service", () => ({
  listCommissionRates: vi.fn(async () => []),
  upsertCommissionRate: vi.fn(async () => ({ id: "r-1" })),
  deleteCommissionRate: vi.fn(async () => undefined),
  getCommissionsByBranch: vi.fn(async () => []),
}));

vi.mock("@/lib/services/labor-cost-service", () => ({
  getLaborCostRatioByBranch: vi.fn(async () => []),
}));

vi.mock("@/lib/services/tenant-config-service", () => ({
  getFinancialTargets: vi.fn(async () => ({ laborCostTargetPercent: 28, laborCostWarnPercent: 32 })),
}));

import { GET as listPayees, POST as createPayee } from "@/app/api/finance/payees/route";
import { PATCH as patchPayee, DELETE as deletePayee } from "@/app/api/finance/payees/[id]/route";
import { GET as getPayeeFinance, POST as postPayeeFinance } from "@/app/api/finance/payees/[id]/finance/route";
import { POST as confirmInvoice } from "@/app/api/finance/expense-invoices/confirm/route";
import { POST as previewInvoice } from "@/app/api/finance/expense-invoices/preview/route";
import { GET as getInvoiceXml } from "@/app/api/finance/expense-invoices/[id]/xml/route";
import { GET as getApprovalsInbox } from "@/app/api/finance/approvals/inbox/route";
import { GET as getSettlements, POST as postSettlement } from "@/app/api/finance/aggregator-settlements/route";
import { PUT as putCashFlowAssumption } from "@/app/api/finance/cash-flow/assumptions/route";
import { GET as getChannelImports, POST as postChannelImport } from "@/app/api/finance/channel-imports/route";
import {
  GET as getCommissionRates,
  POST as postCommissionRate,
  DELETE as deleteCommissionRate,
} from "@/app/api/finance/commission-rates/route";
import { GET as getCommissions } from "@/app/api/finance/commissions/route";
import { POST as postIndicators } from "@/app/api/finance/indicators/route";
import { GET as getLaborCost } from "@/app/api/finance/labor-cost/route";

const VALID_ID = "22222222-2222-4222-8222-222222222222";

describe("CF-05.g6 — rutas restantes de Finanzas (payees, expense-invoices, approvals/inbox, settlements, cash-flow, channel-imports, commissions, indicators, labor-cost)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user.functionalProfile = "FINANZAS";
  });

  it("FINANZAS puede acceder a los endpoints restantes de Finanzas (sin 403)", async () => {
    expect((await listPayees(new NextRequest("http://localhost/api/finance/payees"))).status).toBe(200);
    expect((await getPayeeFinance(new NextRequest("http://localhost/api/finance/payees/p-1/finance"), { params: Promise.resolve({ id: VALID_ID }) })).status).toBe(200);
    expect((await getApprovalsInbox(new NextRequest("http://localhost/api/finance/approvals/inbox"))).status).toBe(200);
    expect((await getSettlements(new NextRequest("http://localhost/api/finance/aggregator-settlements"))).status).toBe(200);
    expect(
      (
        await putCashFlowAssumption(
          new NextRequest("http://localhost/api/finance/cash-flow/assumptions", {
            method: "PUT",
            body: JSON.stringify({ openingBalanceCents: 500000 }),
          }),
        )
      ).status,
    ).toBe(200);
    expect((await getChannelImports(new NextRequest("http://localhost/api/finance/channel-imports"))).status).toBe(200);
    expect((await getCommissionRates(new NextRequest("http://localhost/api/finance/commission-rates"))).status).toBe(200);
    expect(
      (
        await postCommissionRate(
          new NextRequest("http://localhost/api/finance/commission-rates", {
            method: "POST",
            body: JSON.stringify({
              channel: "uber",
              rateBps: 2500,
              effectiveFrom: "2026-11-01",
            }),
          }),
        )
      ).status,
    ).toBe(200);
    expect((await deleteCommissionRate(new NextRequest(`http://localhost/api/finance/commission-rates?id=${VALID_ID}`))).status).toBe(200);
    expect((await getCommissions(new NextRequest("http://localhost/api/finance/commissions"))).status).toBe(200);
    expect(
      (
        await postIndicators(
          new NextRequest("http://localhost/api/finance/indicators", {
            method: "POST",
            body: JSON.stringify({
              netSalesCents: 100000,
              orderCount: 10,
              foodCostCents: 30000,
              wasteCents: 2000,
              laborCostCents: 25000,
              commissionsCents: 5000,
              fixedCostsCents: 15000,
            }),
          }),
        )
      ).status,
    ).toBe(200);
    expect((await getLaborCost(new NextRequest("http://localhost/api/finance/labor-cost"))).status).toBe(200);
  });

  it("COMPRAS, RH, perfil inválido y perfil null reciben 403 en todas las 14 rutas de CF-05.g6", async () => {
    for (const denied of ["COMPRAS", "RH", "INVALID", null] as const) {
      authState.user.functionalProfile = denied;

      expect((await listPayees(new NextRequest("http://localhost/api/finance/payees"))).status).toBe(403);
      expect((await createPayee(new NextRequest("http://localhost/api/finance/payees", { method: "POST", body: JSON.stringify({ name: "X" }) }))).status).toBe(403);
      expect((await patchPayee(new NextRequest("http://localhost/api/finance/payees/1", { method: "PATCH", body: JSON.stringify({ name: "X" }) }), { params: Promise.resolve({ id: VALID_ID }) })).status).toBe(403);
      expect((await deletePayee(new NextRequest("http://localhost/api/finance/payees/1", { method: "DELETE" }), { params: Promise.resolve({ id: VALID_ID }) })).status).toBe(403);
      expect((await getPayeeFinance(new NextRequest("http://localhost/api/finance/payees/1/finance"), { params: Promise.resolve({ id: VALID_ID }) })).status).toBe(403);
      expect((await postPayeeFinance(new NextRequest("http://localhost/api/finance/payees/1/finance", { method: "POST", body: JSON.stringify({}) }), { params: Promise.resolve({ id: VALID_ID }) })).status).toBe(403);
      expect((await confirmInvoice(new NextRequest("http://localhost/api/finance/expense-invoices/confirm", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await previewInvoice(new NextRequest("http://localhost/api/finance/expense-invoices/preview", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getInvoiceXml(new NextRequest("http://localhost/api/finance/expense-invoices/1/xml"), { params: Promise.resolve({ id: VALID_ID }) })).status).toBe(403);
      expect((await getApprovalsInbox(new NextRequest("http://localhost/api/finance/approvals/inbox"))).status).toBe(403);
      expect((await getSettlements(new NextRequest("http://localhost/api/finance/aggregator-settlements"))).status).toBe(403);
      expect((await postSettlement(new NextRequest("http://localhost/api/finance/aggregator-settlements", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await putCashFlowAssumption(new NextRequest("http://localhost/api/finance/cash-flow/assumptions", { method: "PUT", body: JSON.stringify({ openingBalanceCents: 1 }) }))).status).toBe(403);
      expect((await getChannelImports(new NextRequest("http://localhost/api/finance/channel-imports"))).status).toBe(403);
      expect((await postChannelImport(new NextRequest("http://localhost/api/finance/channel-imports", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getCommissionRates(new NextRequest("http://localhost/api/finance/commission-rates"))).status).toBe(403);
      expect((await postCommissionRate(new NextRequest("http://localhost/api/finance/commission-rates", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await deleteCommissionRate(new NextRequest(`http://localhost/api/finance/commission-rates?id=${VALID_ID}`))).status).toBe(403);
      expect((await getCommissions(new NextRequest("http://localhost/api/finance/commissions"))).status).toBe(403);
      expect((await postIndicators(new NextRequest("http://localhost/api/finance/indicators", { method: "POST", body: JSON.stringify({}) }))).status).toBe(403);
      expect((await getLaborCost(new NextRequest("http://localhost/api/finance/labor-cost"))).status).toBe(403);
    }
  });
});
