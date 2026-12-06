import { describe, it, expect } from "vitest";
import { stockCountScopesOverlap } from "@/lib/services/stock-count-service";

describe("QSR-INV-06 (Task 9): concurrencia de conteos físicos en áreas/categorías disjuntas", () => {
  it("permite conteos simultáneos en categorías distintas de la misma sucursal", () => {
    expect(
      stockCountScopesOverlap(
        { categories: ["Carnes"], storageLocationId: null },
        { categories: ["Abarrotes"], storageLocationId: null },
      ),
    ).toBe(false);
  });

  it("permite conteos simultáneos de la misma categoría en ubicaciones físicas distintas", () => {
    expect(
      stockCountScopesOverlap(
        { categories: ["Carnes"], storageLocationId: "loc-camara-fria" },
        { categories: ["Carnes"], storageLocationId: "loc-congelador" },
      ),
    ).toBe(false);
  });

  it("bloquea traslape cuando comparten categoría y alguno cubre toda la sucursal o la misma ubicación", () => {
    expect(
      stockCountScopesOverlap(
        { categories: ["Carnes"], storageLocationId: null },
        { categories: ["Carnes"], storageLocationId: "loc-camara-fria" },
      ),
    ).toBe(true);

    expect(
      stockCountScopesOverlap(
        { categories: ["Carnes", "Lácteos"], storageLocationId: "loc-camara-fria" },
        { categories: ["lácteos"], storageLocationId: "loc-camara-fria" },
      ),
    ).toBe(true);
  });

  it("aplica fail-closed cuando un conteo legado no declaró categorías", () => {
    expect(
      stockCountScopesOverlap(
        { categories: [], storageLocationId: null },
        { categories: ["Abarrotes"], storageLocationId: "loc-seco" },
      ),
    ).toBe(true);
  });
});
