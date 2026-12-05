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
    withTenantAuth: (handler: (req: NextRequest, ctx: { auth: typeof authState; params?: unknown }) => Promise<Response>) =>
      async (req: NextRequest, routeCtx?: { params?: unknown }) => {
        try {
          return await handler(req, { auth: authState, params: routeCtx?.params });
        } catch (error) {
          return ApiHandler.error(error);
        }
      },
    withRoleAuth: (_roles: string[], handler: (req: NextRequest, ctx: { auth: typeof authState; params?: unknown }) => Promise<Response>) =>
      async (req: NextRequest, routeCtx?: { params?: unknown }) => {
        try {
          return await handler(req, { auth: authState, params: routeCtx?.params });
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
        where: () => ({
          orderBy: async () => [{ id: "44444444-4444-4444-8444-444444444444" }],
          limit: async () => [{ name: "Sucursal A1" }],
        }),
      }),
    })),
  },
}));

vi.mock("@/lib/services/expense-service", () => ({
  getOperatingExpenses: vi.fn(async () => ({ items: [], truncated: false })),
  createOperatingExpense: vi.fn(async () => ({ id: "exp-1" })),
  approveOperatingExpense: vi.fn(async () => ({ id: "exp-1", status: "APPROVED" })),
  rejectOperatingExpense: vi.fn(async () => ({ id: "exp-1", status: "REJECTED" })),
  markPaidOperatingExpense: vi.fn(async () => ({ id: "exp-1", status: "PAID" })),
  rescheduleOperatingExpense: vi.fn(async () => ({ id: "exp-1", dueDate: "2026-12-30" })),
}));

vi.mock("@/lib/services/budget-service", () => ({
  getBudgetConsumption: vi.fn(async () => ({ rows: [], unclassified: { amountCents: 0, percentOfTotal: 0 }, totalExpensesCents: 0 })),
}));

import { GET as listExpenses, POST as createExpense } from "@/app/api/expenses/route";
import { POST as approveById } from "@/app/api/expenses/[id]/approve/route";
import { POST as payExpense } from "@/app/api/expenses/[id]/pay/route";
import { POST as rescheduleExpense } from "@/app/api/expenses/[id]/reschedule/route";
import { POST as approveBulk } from "@/app/api/expenses/approvals/route";
import { GET as getConsumption } from "@/app/api/expenses/budget-consumption/route";
import { POST as uploadEvidence } from "@/app/api/expenses/evidence/route";
import { POST as rejectExpense } from "@/app/api/expenses/reject/route";

const EXPENSE_ID = "22222222-2222-4222-8222-222222222222";
const BRANCH_ID = "44444444-4444-4444-8444-444444444444";

describe("CF-05.g4 — Rutas de gastos operativos (expenses/*) por perfil funcional", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authState.user.functionalProfile = "FINANZAS";
  });

  it("FINANZAS puede consultar, crear, aprobar, rechazar, pagar, reprogramar y ver consumo presupuestal", async () => {
    const params = Promise.resolve({ id: EXPENSE_ID });

    expect((await listExpenses(new NextRequest("http://localhost/api/expenses"))).status).toBe(200);
    expect(
      (
        await createExpense(
          new NextRequest("http://localhost/api/expenses", {
            method: "POST",
            body: JSON.stringify({
              branchId: BRANCH_ID,
              category: "SERVICIOS",
              amountCents: 150000,
              description: "Luz local",
            }),
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await approveById(
          new NextRequest(`http://localhost/api/expenses/${EXPENSE_ID}/approve`, {
            method: "POST",
            body: JSON.stringify({ action: "APPROVE" }),
          }),
          { params },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await payExpense(
          new NextRequest(`http://localhost/api/expenses/${EXPENSE_ID}/pay`, {
            method: "POST",
            body: JSON.stringify({ paymentMethod: "TRANSFERENCIA" }),
          }),
          { params },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await rescheduleExpense(
          new NextRequest(`http://localhost/api/expenses/${EXPENSE_ID}/reschedule`, {
            method: "POST",
            body: JSON.stringify({ dueDate: "2026-12-30" }),
          }),
          { params },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await approveBulk(
          new NextRequest("http://localhost/api/expenses/approvals", {
            method: "POST",
            body: JSON.stringify({ expenseId: EXPENSE_ID }),
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (await getConsumption(new NextRequest("http://localhost/api/expenses/budget-consumption?month=2026-12"))).status,
    ).toBe(200);
    expect(
      (
        await rejectExpense(
          new NextRequest("http://localhost/api/expenses/reject", {
            method: "POST",
            body: JSON.stringify({ expenseId: EXPENSE_ID, reason: "Sin factura" }),
          }),
        )
      ).status,
    ).toBe(200);
  });

  it("COMPRAS, RH e inválidos reciben 403 en las 8 rutas de expenses/*", async () => {
    const params = Promise.resolve({ id: EXPENSE_ID });

    for (const denied of ["COMPRAS", "RH", "INVALID", null] as const) {
      authState.user.functionalProfile = denied;

      expect((await listExpenses(new NextRequest("http://localhost/api/expenses"))).status).toBe(403);
      expect(
        (
          await createExpense(
            new NextRequest("http://localhost/api/expenses", {
              method: "POST",
              body: JSON.stringify({
                branchId: BRANCH_ID,
                category: "SERVICIOS",
                amountCents: 150000,
                description: "Bloqueado",
              }),
            }),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await approveById(
            new NextRequest(`http://localhost/api/expenses/${EXPENSE_ID}/approve`, {
              method: "POST",
              body: JSON.stringify({ action: "APPROVE" }),
            }),
            { params },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await payExpense(
            new NextRequest(`http://localhost/api/expenses/${EXPENSE_ID}/pay`, {
              method: "POST",
              body: JSON.stringify({ paymentMethod: "TRANSFERENCIA" }),
            }),
            { params },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await rescheduleExpense(
            new NextRequest(`http://localhost/api/expenses/${EXPENSE_ID}/reschedule`, {
              method: "POST",
              body: JSON.stringify({ dueDate: "2026-12-30" }),
            }),
            { params },
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await approveBulk(
            new NextRequest("http://localhost/api/expenses/approvals", {
              method: "POST",
              body: JSON.stringify({ expenseId: EXPENSE_ID }),
            }),
          )
        ).status,
      ).toBe(403);
      expect(
        (await getConsumption(new NextRequest("http://localhost/api/expenses/budget-consumption?month=2026-12"))).status,
      ).toBe(403);
      expect(
        (await uploadEvidence(new NextRequest("http://localhost/api/expenses/evidence", { method: "POST" }))).status,
      ).toBe(403);
      expect(
        (
          await rejectExpense(
            new NextRequest("http://localhost/api/expenses/reject", {
              method: "POST",
              body: JSON.stringify({ expenseId: EXPENSE_ID, reason: "Bloqueado" }),
            }),
          )
        ).status,
      ).toBe(403);
    }
  });
});
