import { describe, expect, it } from "vitest";
import { computeRemainingServiceOrderCommitmentCents } from "@/lib/services/cash-flow-horeca-rules";
import { resolveServiceOrderCfdiDueDate } from "@/lib/services/service-order-cfdi-service";

describe("Service Orders in Cash Flow & CFDI Due Date", () => {
  it("computes remaining service order commitment without double counting invoiced amount", () => {
    expect(computeRemainingServiceOrderCommitmentCents(500_000, 0)).toBe(500_000);
    expect(computeRemainingServiceOrderCommitmentCents(500_000, 200_000)).toBe(300_000);
    expect(computeRemainingServiceOrderCommitmentCents(500_000, 500_000)).toBe(0);
    expect(computeRemainingServiceOrderCommitmentCents(500_000, 600_000)).toBe(0);
    expect(computeRemainingServiceOrderCommitmentCents(0, 0)).toBe(0);
  });

  it("uses explicit dueDate when valid and on or after CFDI emission", () => {
    expect(
      resolveServiceOrderCfdiDueDate({
        invoiceDateIso: "2026-08-01T10:00:00",
        explicitDueDate: "2026-08-31",
        supplierPaymentTermsDays: 15,
      }),
    ).toBe("2026-08-31");
  });

  it("derives dueDate from supplier paymentTermsDays when no explicit dueDate is supplied", () => {
    expect(
      resolveServiceOrderCfdiDueDate({
        invoiceDateIso: "2026-08-01T10:00:00",
        supplierPaymentTermsDays: 30,
      }),
    ).toBe("2026-08-31");
  });

  it("falls back conservatively to CFDI emission date when no explicit dueDate or terms exist", () => {
    expect(
      resolveServiceOrderCfdiDueDate({
        invoiceDateIso: "2026-08-10T09:15:00",
        supplierPaymentTermsDays: 0,
      }),
    ).toBe("2026-08-10");
  });

  it("rejects explicit dueDate earlier than CFDI emission or malformed dates", () => {
    expect(() =>
      resolveServiceOrderCfdiDueDate({
        invoiceDateIso: "2026-08-10T09:15:00",
        explicitDueDate: "2026-08-05",
      }),
    ).toThrow(/no puede ser anterior/i);

    expect(() =>
      resolveServiceOrderCfdiDueDate({
        invoiceDateIso: "2026-08-10T09:15:00",
        explicitDueDate: "2026-02-30",
      }),
    ).toThrow(/formato YYYY-MM-DD/i);
  });
});
