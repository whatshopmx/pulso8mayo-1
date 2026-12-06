import { describe, it, expect } from "vitest";
import { isStoreBranch } from "@/lib/db/schema/core";
import { buildCedisConsolidationPlan } from "@/lib/services/cedis-consolidation-service";

describe("QSR-INV-09 (Tasks 15 & 16): branchType CEDIS y consolidación de requisiciones", () => {
  it("isStoreBranch excluye CEDIS de rankings de tienda y conserva STORE/DARK_KITCHEN/null", () => {
    expect(isStoreBranch({ branchType: "STORE" })).toBe(true);
    expect(isStoreBranch({ branchType: "DARK_KITCHEN" })).toBe(true);
    expect(isStoreBranch({ branchType: undefined })).toBe(true);
    expect(isStoreBranch({ branchType: null })).toBe(true);
    expect(isStoreBranch({ branchType: "CEDIS" })).toBe(false);
  });

  it("buildCedisConsolidationPlan agrupa requisiciones de múltiples tiendas en producción CEDIS + transferencias", () => {
    const plan = buildCedisConsolidationPlan(
      [
        // Sucursal Polanco pide 10 L de salsa (producida por CEDIS) y 5 cajas de servilletas (abasto directo)
        { requisitionId: "req-1", branchId: "b-polanco", itemId: "item-salsa", requestedQuantity: 10 },
        { requisitionId: "req-1", branchId: "b-polanco", itemId: "item-servilletas", requestedQuantity: 5 },
        // Sucursal Roma pide 15 L de la misma salsa y 3 cajas de servilletas
        { requisitionId: "req-2", branchId: "b-roma", itemId: "item-salsa", requestedQuantity: 15 },
        { requisitionId: "req-2", branchId: "b-roma", itemId: "item-servilletas", requestedQuantity: 3 },
        // Requisición del propio CEDIS debe ignorarse para evitar auto-transferencia
        { requisitionId: "req-3", branchId: "b-cedis", itemId: "item-salsa", requestedQuantity: 20 },
      ],
      [{ recipeId: "rec-salsa", outputItemId: "item-salsa", unit: "L" }],
      "b-cedis",
    );

    expect(plan.totalRequisitionsCount).toBe(2);
    expect(plan.productionLines).toHaveLength(1);
    expect(plan.productionLines[0]).toEqual({
      recipeId: "rec-salsa",
      outputItemId: "item-salsa",
      plannedQuantity: 25, // 10 + 15
      unitOfMeasure: "L",
      byBranch: [
        { branchId: "b-polanco", quantity: 10 },
        { branchId: "b-roma", quantity: 15 },
      ],
    });

    expect(plan.transfersByBranch).toHaveLength(2);
    const polanco = plan.transfersByBranch.find((t) => t.toBranchId === "b-polanco");
    const roma = plan.transfersByBranch.find((t) => t.toBranchId === "b-roma");
    expect(polanco?.items).toEqual([
      { itemId: "item-salsa", requestedQuantity: 10 },
      { itemId: "item-servilletas", requestedQuantity: 5 },
    ]);
    expect(roma?.items).toEqual([
      { itemId: "item-salsa", requestedQuantity: 15 },
      { itemId: "item-servilletas", requestedQuantity: 3 },
    ]);
  });
});
