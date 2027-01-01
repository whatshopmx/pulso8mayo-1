import { describe, it, expect } from "vitest";
import { computeNetSuggestedQty } from "@/lib/services/suggested-order-service";

describe("INV-REM-11 + INV-CTL-04: sugerencias de compra descontando inventario en tránsito", () => {
  it("descuenta OCs abiertas (APPROVED/SENT/PARTIALLY_RECEIVED) del faltante contra el punto de reorden", () => {
    // ROP = 50, stock actual = 10, OC abierta = 30 -> pedir solo 10 (no 40)
    const qty = computeNetSuggestedQty({
      parLevel: 50,
      reorderPoint: 50,
      currentStock: 10,
      inTransitPoQty: 30,
      inTransitTransferQty: 0,
    });
    expect(qty).toBe(10);
  });

  it("descuenta transferencias entrantes IN_TRANSIT y devuelve 0 si ya cubren el punto de reorden", () => {
    const qty = computeNetSuggestedQty({
      parLevel: 25,
      reorderPoint: 25,
      currentStock: 5,
      inTransitPoQty: 10,
      inTransitTransferQty: 15,
    });
    expect(qty).toBe(0);
  });

  it("no sugiere compra si el stock efectivo supera el punto de reorden aunque esté bajo maxLevel", () => {
    const qty = computeNetSuggestedQty({
      parLevel: 50,
      reorderPoint: 20,
      currentStock: 25,
      inTransitPoQty: 0,
      inTransitTransferQty: 0,
      maxLevel: 100,
    });
    expect(qty).toBe(0);
  });

  it("conserva precisión decimal de 4 dígitos y pide hasta max(maxLevel ?? parLevel, reorderPoint)", () => {
    const qty = computeNetSuggestedQty({
      parLevel: 12.5,
      reorderPoint: 12.5,
      currentStock: 2.25,
      inTransitPoQty: 4,
      inTransitTransferQty: 0,
      maxLevel: 20,
    });
    // effectiveStock = 6.25 <= ROP; target = max(20, 12.5) = 20 -> 13.75
    expect(qty).toBe(13.75);
  });
});
