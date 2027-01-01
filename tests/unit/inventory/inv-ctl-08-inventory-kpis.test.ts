import { describe, expect, it } from "vitest";
import {
  averageValuationCents,
  computeDailyValuationCents,
  daysOnHand,
  inventoryTurnover,
  periodDaysFromIsoDates,
  resolveValuationUnitCostCents,
  wasteToPurchasesBps,
} from "@/lib/inventory/inventory-kpis";

describe("INV-CTL-08: KPIs puros de control de inventario", () => {
  it("wasteToPurchasesBps: 5000 / 100000 → 500 bps", () => {
    expect(wasteToPurchasesBps(5_000, 100_000)).toBe(500);
  });

  it("wasteToPurchasesBps: compras 0 → null (NO_PURCHASES)", () => {
    expect(wasteToPurchasesBps(5_000, 0)).toBeNull();
    expect(wasteToPurchasesBps(0, 0)).toBeNull();
    expect(wasteToPurchasesBps(5_000, -100)).toBeNull();
  });

  it("inventoryTurnover: 1_000_000 / 250_000 → 4", () => {
    expect(inventoryTurnover(1_000_000, 250_000)).toBe(4);
  });

  it("inventoryTurnover: COGS 0 o inventario promedio 0 → null", () => {
    expect(inventoryTurnover(0, 250_000)).toBeNull();
    expect(inventoryTurnover(1_000_000, 0)).toBeNull();
  });

  it("daysOnHand: inventario promedio 250_000 y COGS 1_000_000 en 30 días → 7.5", () => {
    expect(daysOnHand(250_000, 1_000_000, 30)).toBe(7.5);
  });

  it("daysOnHand: sin COGS, sin inventario o período inválido → null", () => {
    expect(daysOnHand(250_000, 0, 30)).toBeNull();
    expect(daysOnHand(0, 1_000_000, 30)).toBeNull();
    expect(daysOnHand(250_000, 1_000_000, 0)).toBeNull();
  });

  it("periodDaysFromIsoDates cuenta días naturales inclusivos", () => {
    expect(periodDaysFromIsoDates("2027-01-01", "2027-01-30")).toBe(30);
    expect(periodDaysFromIsoDates("2027-01-01", "2027-01-01")).toBe(1);
    expect(periodDaysFromIsoDates("2027-01-30", "2027-01-01")).toBe(0);
  });

  it("averageValuationCents promedia sólo los días con fila y redondea", () => {
    expect(averageValuationCents(750_000, 3)).toBe(250_000);
    expect(averageValuationCents(100, 3)).toBe(33);
    expect(averageValuationCents(0, 0)).toBeNull();
  });

  it("precedencia de costo: lote → promedio → último → estándar (0 es válido)", () => {
    const base = { currentQuantity: "1", averageCost: 200, lastCost: 150, standardCost: 100 };
    expect(resolveValuationUnitCostCents({ ...base, batchUnitCost: 500 })).toBe(500);
    expect(resolveValuationUnitCostCents({ ...base, batchUnitCost: 0 })).toBe(0);
    expect(resolveValuationUnitCostCents({ ...base, batchUnitCost: null })).toBe(200);
    expect(
      resolveValuationUnitCostCents({ ...base, batchUnitCost: null, averageCost: null }),
    ).toBe(150);
    expect(
      resolveValuationUnitCostCents({
        ...base,
        batchUnitCost: null,
        averageCost: null,
        lastCost: null,
      }),
    ).toBe(100);
    expect(
      resolveValuationUnitCostCents({
        ...base,
        batchUnitCost: null,
        averageCost: null,
        lastCost: null,
        standardCost: null,
      }),
    ).toBe(0);
  });

  it("valorización diaria redondea cada lote a centavos y suma enteros", () => {
    expect(
      computeDailyValuationCents([
        {
          currentQuantity: "1.5000",
          batchUnitCost: 333,
          averageCost: 200,
          lastCost: 150,
          standardCost: 100,
        },
        {
          currentQuantity: "2.3333",
          batchUnitCost: null,
          averageCost: null,
          lastCost: 101,
          standardCost: 90,
        },
        {
          currentQuantity: "0.0000",
          batchUnitCost: 999,
          averageCost: null,
          lastCost: null,
          standardCost: null,
        },
        {
          currentQuantity: "1",
          batchUnitCost: null,
          averageCost: null,
          lastCost: null,
          standardCost: null,
        },
      ]),
    ).toBe(500 + 236 + 0);
  });
});
