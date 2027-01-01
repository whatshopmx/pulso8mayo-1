import { describe, expect, it } from "vitest";
import { computeCoveragePar } from "@/lib/inventory/reorder-point";

describe("INV-CTL-05: par por días de cobertura", () => {
  it("calcula avgDailyDemand × targetCoverDays + safetyStockQty", () => {
    expect(
      computeCoveragePar({
        avgDailyDemand: 10,
        targetCoverDays: 7,
        safetyStockQty: 5,
        minLevel: 0,
      }),
    ).toBe(75);
  });

  it("respeta minLevel cuando es mayor que la cobertura calculada", () => {
    expect(
      computeCoveragePar({
        avgDailyDemand: 2,
        targetCoverDays: 3,
        safetyStockQty: 1,
        minLevel: 20,
      }),
    ).toBe(20);
  });

  it("redondea a 4 decimales", () => {
    expect(
      computeCoveragePar({
        avgDailyDemand: 1 / 3,
        targetCoverDays: 7,
        safetyStockQty: 0,
        minLevel: 0,
      }),
    ).toBe(2.3333);
  });
});
