import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockDetectViolations,
  mockGetOperatingExpenses,
  mockListUnifiedApprovalInbox,
  mockSelect,
} = vi.hoisted(() => ({
  mockDetectViolations: vi.fn(),
  mockGetOperatingExpenses: vi.fn(),
  mockListUnifiedApprovalInbox: vi.fn(),
  mockSelect: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: mockSelect,
  },
}));

vi.mock("@/lib/services/control-interno-service", () => ({
  detectViolations: mockDetectViolations,
}));

vi.mock("@/lib/services/expense-service", () => ({
  getOperatingExpenses: mockGetOperatingExpenses,
}));

vi.mock("@/lib/services/budget-service", () => ({
  checkBudgetAvailability: vi.fn(),
}));

vi.mock("@/lib/services/unified-approval-inbox-service", () => ({
  listUnifiedApprovalInbox: mockListUnifiedApprovalInbox,
}));

import { getAttentionSummary } from "@/lib/services/attention-service";

describe("Task 7: getAttentionSummary unifica Hoy + Aprobaciones sin duplicar gastos", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDetectViolations.mockResolvedValue([]);
    mockGetOperatingExpenses.mockResolvedValue({
      items: [
        {
          id: "exp-1",
          branchId: "b-1",
          branchName: "Polanco",
          category: "MANTENIMIENTO",
          amountCents: 120_000,
          description: "Reparación horno",
          createdAt: new Date().toISOString(),
          requiredApproverRole: "ADMIN",
        },
      ],
    });
    mockSelect.mockReturnValue({
      from: () => ({
        innerJoin: () => ({
          where: () => ({
            orderBy: () => Promise.resolve([]),
          }),
        }),
      }),
    });
    mockListUnifiedApprovalInbox.mockResolvedValue([
      {
        id: "exp-1",
        source: "EXPENSE",
        sourceLabel: "Gasto operativo",
        docId: "exp-1",
        title: "Reparación horno",
        amountCents: 120_000,
        requesterName: "Luis",
        requiredRole: "ADMIN",
        createdAt: new Date().toISOString(),
        branchId: "b-1",
        branchName: "Polanco",
        actionHref: "/dashboard/finance/expenses?focus=exp-1",
      },
      {
        id: "run-1",
        source: "PAYMENT_RUN",
        sourceLabel: "Corrida de pago",
        docId: "run-1",
        title: "Corrida Quincenal",
        amountCents: 850_000,
        requesterName: "Ana",
        requiredRole: "OWNER",
        createdAt: new Date().toISOString(),
        branchId: null,
        branchName: null,
        actionHref: "/dashboard/finance/treasury/runs/run-1",
      },
      {
        id: "oc-1",
        source: "OC",
        sourceLabel: "Orden de compra",
        docId: "oc-1",
        title: "OC-0042 Carnes",
        amountCents: 310_000,
        requesterName: "Carlos",
        requiredRole: "ADMIN",
        createdAt: new Date().toISOString(),
        branchId: "b-1",
        branchName: "Polanco",
        actionHref: "/dashboard/inventory/purchase-orders?focus=oc-1",
      },
    ]);
  });

  it("incluye OC y Corridas de Pago y omite EXPENSE del inbox unificado para no duplicar gastos", async () => {
    const summary = await getAttentionSummary("comp-1", null, {
      id: "user-owner",
      role: "OWNER",
      scope: { kind: "ALL" },
    });

    expect(summary.counts.expense).toBe(1);
    expect(summary.counts.approval).toBe(2);
    expect(summary.counts.total).toBe(3);

    const runItem = summary.items.find((i) => i.rawId === "run-1");
    expect(runItem?.sourceType).toBe("approval");
    expect(runItem?.severity).toBe("HIGH");
    expect(runItem?.approvalMeta?.source).toBe("PAYMENT_RUN");
  });
});
