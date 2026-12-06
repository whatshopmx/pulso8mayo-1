import { describe, it, expect } from "vitest";
import {
  computeMultiUnitBaseTotal,
  extractAlternateUnitsForBase,
  normalizeStockCount,
} from "@/lib/workflows/stock-count-grid";

describe("QSR-INV-06 (Tasks 10 & 11): captura multi-unidad compuesta y presentaciones en conteo", () => {
  it("extractAlternateUnitsForBase deriva conversiones directas e inversas sin duplicados", () => {
    const alts = extractAlternateUnitsForBase("KG", [
      { fromUnit: "CAJA", toUnit: "KG", factor: 12 },
      { fromUnit: "BOLSA", toUnit: "KG", factor: 0.5 },
      { fromUnit: "KG", toUnit: "G", factor: 1000 }, // inversa: 1 G = 0.001 KG
      { fromUnit: "CAJA", toUnit: "L", factor: 6 }, // otra unidad base: se ignora
    ]);

    expect(alts).toEqual([
      { unit: "CAJA", factorToBase: 12 },
      { unit: "BOLSA", factorToBase: 0.5 },
      { unit: "G", factorToBase: 0.001 },
    ]);
  });

  it("computeMultiUnitBaseTotal suma presentaciones + suelto con precisión 4dp", () => {
    // 2 cajas de 12 kg + 3 bolsas de 0.5 kg + 0.25 kg sueltos = 25.7500 KG
    const total = computeMultiUnitBaseTotal(0.25, [
      { quantity: 2, factorToBase: 12 },
      { quantity: 3, factorToBase: 0.5 },
    ]);
    expect(total).toBe(25.75);

    // Ignora valores negativos o NaN sin corromper la suma
    const safe = computeMultiUnitBaseTotal(Number.NaN, [
      { quantity: -1, factorToBase: 12 },
      { quantity: 1.5, factorToBase: 2 },
    ]);
    expect(safe).toBe(3);
  });

  it("normalizeStockCount conserva metadatos shelf-to-sheet y presentaciones en el contrato existente", () => {
    const scope = [
      {
        itemId: "item-1",
        batchId: "batch-1",
        name: "Pechuga de Pollo",
        sku: "POL-01",
        unit: "KG",
        lotNumber: "L-100",
        systemQuantity: 24,
        storageLocationName: "Cámara Fría 1",
        alternateUnits: [{ unit: "CAJA", factorToBase: 12 }],
      },
    ];

    const normalized = normalizeStockCount(
      scope,
      JSON.stringify({
        kind: "stock_count",
        rows: [{ itemId: "item-1", batchId: "batch-1", countedQuantity: "25.75" }],
      }),
      true,
    );

    expect(normalized.rows[0].countedQuantity).toBe(25.75);
    expect(normalized.rows[0].storageLocationName).toBe("Cámara Fría 1");
    expect(normalized.rows[0].alternateUnits).toEqual([{ unit: "CAJA", factorToBase: 12 }]);
  });
});
