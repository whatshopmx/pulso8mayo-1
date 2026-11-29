/**
 * Checkpoint 7.2 (FIN-04, FIN-05, FIN-02.b) — Pruebas V3 HTTP y reglas de presupuesto.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  EXPENSE_COMMITTING_STATUSES,
  computeBudgetStatus,
} from "@/lib/services/budget-service";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: { id: "u-admin", role: "ADMIN", branchId: null as string | null },
  },
  createOrGetPaymentRequest: vi.fn(),
  approvePaymentRequest: vi.fn(),
  recordPaymentRequestExecution: vi.fn(),
  listPaymentRequests: vi.fn(),
  readFrozenPeriodPnL: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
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

vi.mock("@/lib/services/payment-request-service", () => ({
  createOrGetPaymentRequest: mocks.createOrGetPaymentRequest,
  approvePaymentRequest: mocks.approvePaymentRequest,
  recordPaymentRequestExecution: mocks.recordPaymentRequestExecution,
  listPaymentRequests: mocks.listPaymentRequests,
}));

vi.mock("@/lib/services/frozen-pnl-service", () => ({
  readFrozenPeriodPnL: mocks.readFrozenPeriodPnL,
}));

import {
  GET as getPaymentRequests,
  POST as postPaymentRequests,
} from "@/app/api/finance/payment-requests/route";
import { GET as getFrozenPnL } from "@/app/api/finance/pnl/frozen/route";

const REQ_1 = "44444444-4444-4444-8444-444444444444";

describe("FIN-04 — Contrato HTTP V3 (/api/finance/payment-requests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    mocks.createOrGetPaymentRequest.mockResolvedValue({
      request: { id: REQ_1, approvalStatus: "PENDING", executionStatus: "UNPAID" },
      created: true,
    });
    mocks.approvePaymentRequest.mockResolvedValue({
      id: REQ_1,
      approvalStatus: "APPROVED",
      executionStatus: "UNPAID",
    });
    mocks.recordPaymentRequestExecution.mockResolvedValue({
      id: REQ_1,
      approvalStatus: "APPROVED",
      executionStatus: "PARTIAL",
      remainingBalanceCents: 50_000,
    });
    mocks.listPaymentRequests.mockResolvedValue([{ id: REQ_1 }]);
  });

  it("crea, aprueba y ejecuta solicitudes con RBAC (EMPLEADO -> 403)", async () => {
    const cRes = await postPaymentRequests(
      new NextRequest("http://localhost/api/finance/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE",
          obligationType: "INVOICE",
          obligationId: "inv-100",
          description: "Factura proveedor carne",
          totalAmountCents: 100_000,
        }),
      }),
    );
    expect(cRes.status).toBe(200);

    const aRes = await postPaymentRequests(
      new NextRequest("http://localhost/api/finance/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "APPROVE", requestId: REQ_1 }),
      }),
    );
    expect(aRes.status).toBe(200);

    const eRes = await postPaymentRequests(
      new NextRequest("http://localhost/api/finance/payment-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "EXECUTE", requestId: REQ_1, amountCents: 50_000 }),
      }),
    );
    expect(eRes.status).toBe(200);

    const gRes = await getPaymentRequests(new NextRequest("http://localhost/api/finance/payment-requests"));
    expect(gRes.status).toBe(200);

    mocks.auth.user = { id: "u-emp", role: "EMPLEADO", branchId: "b-1" };
    const denied = await getPaymentRequests(new NextRequest("http://localhost/api/finance/payment-requests"));
    expect(denied.status).toBe(403);
  });
});

describe("FIN-05 — Presupuestos: gasto rechazado no consume presupuesto (V3)", () => {
  it("EXPENSE_COMMITTING_STATUSES excluye REJECTED y computeBudgetStatus refleja el saldo exacto", () => {
    expect((EXPENSE_COMMITTING_STATUSES as readonly string[]).includes("REJECTED")).toBe(false);
    expect(computeBudgetStatus(100_000, [40_000, 15_000])).toEqual({
      budgeted: 100_000,
      committed: 55_000,
      available: 45_000,
    });
  });
});

describe("FIN-02.b — Contrato HTTP V3 (/api/finance/pnl/frozen)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
    mocks.readFrozenPeriodPnL.mockResolvedValue({
      version: 1,
      state: "CLOSED",
      provisionality: "FIRM",
      payload: { year: 2026, month: 11, laborConsistentWithApprovedPayroll: true, branches: [] },
    });
  });

  it("lee P&L congelado por año/mes/versión, valida parámetros (400) y bloquea EMPLEADO (403)", async () => {
    const ok = await getFrozenPnL(new NextRequest("http://localhost/api/finance/pnl/frozen?year=2026&month=11"));
    expect(ok.status).toBe(200);
    expect(mocks.readFrozenPeriodPnL).toHaveBeenCalledWith({
      companyId: mocks.auth.tenantId,
      year: 2026,
      month: 11,
      version: undefined,
    });

    const bad = await getFrozenPnL(new NextRequest("http://localhost/api/finance/pnl/frozen?year=2026&month=15"));
    expect(bad.status).toBe(400);

    mocks.auth.user = { id: "u-emp", role: "EMPLEADO", branchId: "b-1" };
    const denied = await getFrozenPnL(new NextRequest("http://localhost/api/finance/pnl/frozen?year=2026&month=11"));
    expect(denied.status).toBe(403);
  });
});
