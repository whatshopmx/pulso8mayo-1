import { describe, expect, it } from "vitest";
import {
  computeMonthlyDepreciationAmountCents,
  defaultMonthlyDepreciationCents,
} from "@/lib/services/accounting/depreciation-service";

describe("fixed asset monthly depreciation calculation (idempotent & residual cap)", () => {
  it("computes straight-line monthly depreciation and caps final month to exact residual cents", () => {
    // Asset cost: $10,000.00 (1_000_000c) over 3 months -> monthly = 333_333c
    const monthly = defaultMonthlyDepreciationCents(1_000_000, 3);
    expect(monthly).toBe(333_333);

    const asset = {
      active: true,
      acquisitionDate: "2026-01-10",
      acquisitionCostCents: 1_000_000,
      monthlyDepreciationCents: monthly,
    };

    const m1 = computeMonthlyDepreciationAmountCents(asset, 0, 2026, 1);
    const m2 = computeMonthlyDepreciationAmountCents(asset, m1, 2026, 2);
    const m3 = computeMonthlyDepreciationAmountCents(asset, m1 + m2, 2026, 3);
    const m4 = computeMonthlyDepreciationAmountCents(asset, m1 + m2 + m3, 2026, 4);

    expect(m1).toBe(333_333);
    expect(m2).toBe(333_333);
    expect(m3).toBe(333_333); // 999_999
    // Residual 1 cent in month 4 -> exact cost 1_000_000, then 0 forever
    expect(m4).toBe(1);
    expect(computeMonthlyDepreciationAmountCents(asset, 1_000_000, 2026, 5)).toBe(0);
  });

  it("excludes inactive assets and assets acquired after the period end", () => {
    expect(
      computeMonthlyDepreciationAmountCents(
        {
          active: false,
          acquisitionDate: "2026-01-01",
          acquisitionCostCents: 100_000,
          monthlyDepreciationCents: 10_000,
        },
        0,
        2026,
        2,
      ),
    ).toBe(0);

    expect(
      computeMonthlyDepreciationAmountCents(
        {
          active: true,
          acquisitionDate: "2026-04-01",
          acquisitionCostCents: 100_000,
          monthlyDepreciationCents: 10_000,
        },
        0,
        2026,
        3,
      ),
    ).toBe(0);
  });
});
