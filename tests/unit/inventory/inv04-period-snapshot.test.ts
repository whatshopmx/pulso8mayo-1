import { describe, expect, it } from "vitest";
import {
  computeInventoryPeriodSnapshot,
  validateInventorySnapshotReopen,
  validateInventorySnapshotWindow,
  type SnapshotItemCatalogInput,
} from "@/lib/services/inventory-period-snapshot-rules";

describe("INV-04 — Reglas puras de snapshot de costo y varianza de inventario", () => {
  it("valida ventana YYYY-MM-DD, orden de fechas y límite de 366 días", () => {
    expect(validateInventorySnapshotWindow("2026-11-01", "2026-11-30")).toMatchObject({
      valid: true,
      days: 30,
    });
    expect(validateInventorySnapshotWindow("2026-11-30", "2026-11-01").valid).toBe(false);
    expect(validateInventorySnapshotWindow("2026-11-1", "2026-11-30").valid).toBe(false);
    expect(validateInventorySnapshotWindow("2025-01-01", "2026-12-31").valid).toBe(false);
  });

  it("exige rol >= ADMIN y motivo de 10..500 chars para reabrir", () => {
    expect(validateInventorySnapshotReopen({ actorRole: "GERENTE", reason: "Motivo suficientemente largo" })).toMatchObject({
      ok: false,
      statusCode: 403,
    });
    expect(validateInventorySnapshotReopen({ actorRole: "ADMIN", reason: "corto" })).toMatchObject({
      ok: false,
      statusCode: 400,
    });
    expect(validateInventorySnapshotReopen({ actorRole: "ADMIN", reason: "  Corrección de factura de proveedor recibida tarde  " })).toEqual({
      ok: true,
      reason: "Corrección de factura de proveedor recibida tarde",
    });
  });

  it("congela unidades, fuentes, costos y varianza de forma determinista con fallback explícito", () => {
    const items = new Map<string, SnapshotItemCatalogInput>([
      [
        "item-pollo",
        {
          id: "item-pollo",
          sku: "POL-01",
          name: "Pechuga de Pollo",
          unit: "KG",
          lastCostCents: 12000,
          averageCostCents: 11000,
        },
      ],
      [
        "item-aceite",
        {
          id: "item-aceite",
          sku: "ACE-01",
          name: "Aceite Vegetal",
          unit: "L",
          lastCostCents: 4500,
          averageCostCents: null, // obliga fallback a last_cost en AVERAGE_COST
        },
      ],
    ]);

    const snap = computeInventoryPeriodSnapshot({
      costingMethod: "AVERAGE_COST",
      stockCountInstanceIds: ["sc-2", "sc-1", "sc-1"],
      itemsById: items,
      movements: [
        // 10 KG consumo con AVERAGE_COST -> 110,000c
        { id: "m1", itemId: "item-pollo", type: "USAGE", quantityChange: -10 },
        // 1 KG merma -> 11,000c
        { id: "m2", itemId: "item-pollo", type: "WASTE", quantityChange: -1 },
        // -0.5 KG faltante de conteo -> -5,500c (aumenta varianza de costo en +5,500c)
        { id: "m3", itemId: "item-pollo", type: "ADJUSTMENT", quantityChange: -0.5 },
        // 2 L consumo aceite con fallback LAST_COST -> 9,000c
        { id: "m4", itemId: "item-aceite", type: "USAGE", quantityChange: -2 },
        // 5 KG recepción pollo con valoración congelada FC-14 -> 58,000c
        { id: "m5", itemId: "item-pollo", type: "RECEIVING", quantityChange: 5, frozenAmountCents: 58000 },
      ],
    });

    expect(snap.usageCostCents).toBe(119000);
    expect(snap.wasteCostCents).toBe(11000);
    expect(snap.adjustmentCostCents).toBe(-5500);
    expect(snap.receivingCostCents).toBe(58000);
    // variance = waste (11,000) - adjustment (-5,500) = 16,500c
    expect(snap.varianceCostCents).toBe(16500);
    // wastePercentBps = round(11000 / (119000 + 11000) * 10000) = 846 (8.46%)
    expect(snap.wastePercentBps).toBe(846);
    expect(snap.usedCostFallback).toBe(true);
    expect(snap.sources).toMatchObject({
      movementCount: 5,
      usageMovementCount: 2,
      wasteMovementCount: 1,
      adjustmentMovementCount: 1,
      receivingMovementCount: 1,
      stockCountInstanceIds: ["sc-1", "sc-2"],
      costValuationSource: "MIXED",
      uncostedLineCount: 0,
      usedCostFallback: true,
    });

    const pollo = snap.itemLines.find((l) => l.itemId === "item-pollo")!;
    expect(pollo).toMatchObject({
      unit: "KG",
      unitCostCents: 11000,
      usageQty: 10,
      wasteQty: 1,
      adjustmentQty: -0.5,
      varianceQty: 1.5,
      varianceCostCents: 16500,
    });
    const aceite = snap.itemLines.find((l) => l.itemId === "item-aceite")!;
    expect(aceite).toMatchObject({
      unit: "L",
      unitCostCents: 4500,
      costSource: "LAST_COST",
    });
    expect(snap.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
});
