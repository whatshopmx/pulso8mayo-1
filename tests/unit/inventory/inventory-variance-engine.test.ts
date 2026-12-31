import { describe, expect, it } from "vitest";
import { computePeriodInventoryVariance } from "@/lib/services/inventory-variance-engine";

describe("QSR Slice 3 — Motor INVENTORY_DIFF (Teórico vs Real y varianza 1–2%)", () => {
  it("calcula Consumo Real = Inv Inicial + Compras + Traspasos In - Traspasos Out - Inv Final y diagnostica severidad 1%-2%", () => {
    // Ventas netas semanales = $100,000.00 MXN (10,000,000 centavos)
    const report = computePeriodInventoryVariance({
      branchId: "branch-condesa",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-07",
      netSalesCents: 10_000_000,
      items: [
        // Pollo: 20 + 50 + 5 (in) - 10 (out) - 15 (fin) = 50 kg reales vs 48 kg teóricos -> +2 kg faltante ($240 = 0.24% ventas -> OK)
        {
          itemId: "pollo",
          itemName: "Pechuga de Pollo",
          unit: "kg",
          unitCostCents: 12_000,
          openingQty: 20,
          purchasesQty: 50,
          transfersInQty: 5,
          transfersOutQty: 10,
          closingQty: 15,
          recordedWasteQty: 1,
          theoreticalQty: 48,
        },
        // Rib Eye: 10 + 30 + 0 - 0 - 5 = 35 kg reales vs 29 kg teóricos -> +6 kg faltante ($2,700 = 2.7% ventas -> CRITICAL)
        {
          itemId: "ribeye",
          itemName: "Rib Eye",
          unit: "kg",
          unitCostCents: 45_000,
          openingQty: 10,
          purchasesQty: 30,
          transfersInQty: 0,
          transfersOutQty: 0,
          closingQty: 5,
          recordedWasteQty: 0.5,
          theoreticalQty: 29,
        },
      ],
    });

    const pollo = report.skus[0];
    expect(pollo.actualConsumptionQty).toBe(50);
    expect(pollo.transfersNetQty).toBe(-5);
    expect(pollo.varianceQty).toBe(2);
    expect(pollo.unexplainedVarianceQty).toBe(1);
    expect(pollo.variancePctOfSales).toBe(0.24);
    expect(pollo.severity).toBe("OK");
    expect(pollo.probableCause).toBe("WITHIN_TOLERANCE");

    const ribeye = report.skus[1];
    expect(ribeye.actualConsumptionQty).toBe(35);
    expect(ribeye.varianceQty).toBe(6);
    expect(ribeye.varianceCents).toBe(270_000);
    expect(ribeye.variancePctOfSales).toBe(2.7);
    expect(ribeye.severity).toBe("CRITICAL");
    expect(ribeye.probableCause).toBe("OVERPORTIONING_OR_THEFT");

    expect(report.totalVarianceCents).toBe(294_000);
    expect(report.totalVariancePctOfSales).toBe(2.94);
    expect(report.overallSeverity).toBe("CRITICAL");
  });

  it("detecta traspasos/capturas fantasma (consumo real negativo) y períodos sin conteo final", () => {
    const report = computePeriodInventoryVariance({
      branchId: "branch-polanco",
      periodStart: "2026-12-01",
      periodEnd: "2026-12-07",
      netSalesCents: 5_000_000,
      items: [
        // Inv Final (25) > Inv Ini (10) + Compras (5) -> consumo real = -10 (factura o traspaso no capturado!)
        {
          itemId: "pan",
          itemName: "Pan Brioche",
          unit: "pza",
          unitCostCents: 1_500,
          openingQty: 10,
          purchasesQty: 5,
          transfersInQty: 0,
          transfersOutQty: 0,
          closingQty: 25,
          theoreticalQty: 8,
        },
        // Sin conteo final -> INCOMPLETE_PERIOD
        {
          itemId: "queso",
          itemName: "Queso",
          unit: "kg",
          unitCostCents: 18_000,
          openingQty: 10,
          purchasesQty: 5,
          transfersInQty: 0,
          transfersOutQty: 0,
          closingQty: null,
          theoreticalQty: 8,
        },
      ],
    });

    expect(report.skus[0].actualConsumptionQty).toBe(-10);
    expect(report.skus[0].severity).toBe("CRITICAL");
    expect(report.skus[0].probableCause).toBe("CAPTURE_OR_TRANSFER_GHOST");

    expect(report.skus[1].severity).toBe("INCOMPLETE_PERIOD");
    expect(report.skus[1].probableCause).toBe("INCOMPLETE_COUNT");
    expect(report.incompleteSkuCount).toBe(1);
  });
});
