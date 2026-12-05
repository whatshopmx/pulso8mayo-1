import { describe, it, expect } from "vitest";
import { computeNetSuggestedQty } from "@/lib/services/suggested-order-service";

describe("INV-REM-11: sugerencias de compra descontando inventario en tránsito", () => {
  it("descuenta OCs abiertas (APPROVED/SENT/PARTIALLY_RECEIVED) del faltante contra PAR", () => {
    // PAR = 50, stock actual = 10, OC abierta = 30 -> pedir solo 10 (no 40)
    const qty = computeNetSuggestedQty({
      parLevel: 50,
      currentStock: 10,
      inTransitPoQty: 30,
      inTransitTransferQty: 0,
    });
    expect(qty).toBe(10);
  });

  it("descuenta transferencias entrantes IN_TRANSIT y devuelve 0 si ya cubren el PAR", () => {
    const qty = computeNetSuggestedQty({
      parLevel: 25,
      currentStock: 5,
      inTransitPoQty: 10,
      inTransitTransferQty: 15,
    });
    expect(qty).toBe(0);
  });

  it("conserva precisión decimal de 4 dígitos y respeta maxLevel", () => {
    const qty = computeNetSuggestedQty({
      parLevel: 12.5,
      currentStock: 2.25,
      inTransitPoQty: 4,
      inTransitTransferQty: 0,
      maxLevel: 10,
    });
    // effectiveStock = 6.25; par - eff = 6.25; max - eff = 3.75 -> topado a 3.75
    expect(qty).toBe(3.75);
  });
});
