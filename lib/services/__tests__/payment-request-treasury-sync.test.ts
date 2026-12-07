import { describe, expect, it, vi } from "vitest";
import {
  linkPaymentRequestToRunInTx,
  mapPaymentRunItemTypeToObligationType,
  syncPaymentRequestSettlementInTx,
} from "@/lib/services/payment-request-service";

function makeMockTx(existingRow: Record<string, unknown> | null) {
  let updatedSet: Record<string, unknown> | null = null;
  const tx = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          for: vi.fn(() => ({
            limit: vi.fn(async () => (existingRow ? [existingRow] : [])),
          })),
        })),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn((vals: Record<string, unknown>) => {
        updatedSet = vals;
        return {
          where: vi.fn(() => ({
            returning: vi.fn(async () => (existingRow ? [{ ...existingRow, ...vals }] : [])),
          })),
        };
      }),
    })),
  };
  return { tx: tx as unknown as Parameters<typeof syncPaymentRequestSettlementInTx>[0], getUpdated: () => updatedSet };
}

describe("Payment Request ↔ Treasury Synchronization", () => {
  it("maps treasury item types to payment_requests obligation types", () => {
    expect(mapPaymentRunItemTypeToObligationType("INVOICE")).toBe("INVOICE");
    expect(mapPaymentRunItemTypeToObligationType("OPERATING_EXPENSE")).toBe("EXPENSE");
    expect(mapPaymentRunItemTypeToObligationType("SERVICE_ORDER")).toBe("SERVICE_ORDER");
    expect(mapPaymentRunItemTypeToObligationType("PAYROLL")).toBe("PAYROLL");
    expect(mapPaymentRunItemTypeToObligationType("TAXES")).toBeNull();
    expect(mapPaymentRunItemTypeToObligationType("PETTY_CASH_REIMBURSEMENT")).toBeNull();
  });

  it("links APPROVED open payment request to a payment run when scheduled", async () => {
    const { tx, getUpdated } = makeMockTx({
      id: "pr-1",
      approvalStatus: "APPROVED",
      executionStatus: "UNPAID",
      totalAmountCents: 100_000,
      paidAmountCents: 0,
      remainingBalanceCents: 100_000,
    });

    const linked = await linkPaymentRequestToRunInTx(tx, {
      companyId: "co-1",
      itemType: "OPERATING_EXPENSE",
      referenceId: "exp-1",
      paymentRunId: "run-1",
    });

    expect(linked?.paymentRunId).toBe("run-1");
    expect(getUpdated()).toMatchObject({ paymentRunId: "run-1" });
  });

  it("applies partial and full settlement atomically without overpaying", async () => {
    const { tx, getUpdated } = makeMockTx({
      id: "pr-2",
      approvalStatus: "APPROVED",
      executionStatus: "UNPAID",
      totalAmountCents: 100_000,
      paidAmountCents: 40_000,
      remainingBalanceCents: 60_000,
    });

    const settled = await syncPaymentRequestSettlementInTx(tx, {
      companyId: "co-1",
      itemType: "SERVICE_ORDER",
      referenceId: "so-1",
      amountCents: 80_000, // exceeds remaining 60_000 -> capped at remaining
      paymentRunId: "run-2",
    });

    expect(settled).toMatchObject({
      paidAmountCents: 100_000,
      remainingBalanceCents: 0,
      executionStatus: "PAID",
      paymentRunId: "run-2",
    });
    expect(getUpdated()).toMatchObject({
      paidAmountCents: 100_000,
      remainingBalanceCents: 0,
      executionStatus: "PAID",
    });
  });

  it("ignores PENDING or already PAID payment requests safely", async () => {
    const pendingMock = makeMockTx({
      id: "pr-3",
      approvalStatus: "PENDING",
      executionStatus: "UNPAID",
      totalAmountCents: 50_000,
      paidAmountCents: 0,
      remainingBalanceCents: 50_000,
    });

    const res = await syncPaymentRequestSettlementInTx(pendingMock.tx, {
      companyId: "co-1",
      itemType: "INVOICE",
      referenceId: "inv-1",
      amountCents: 50_000,
      paymentRunId: "run-3",
    });
    expect(res).toBeNull();
    expect(pendingMock.getUpdated()).toBeNull();
  });
});
