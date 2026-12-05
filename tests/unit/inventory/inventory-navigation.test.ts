import { describe, it, expect } from "vitest";
import {
  getInventoryNavigationGroups,
  evaluateFoodCostStatus,
} from "@/lib/inventory/inventory-navigation";

describe("INV-REM-16: navegación por rol + tenantOperatingConfig y semáforo Food Cost", () => {
  it("limita cada grupo a máximo 6 ítems y adapta etiquetas según purchasingStructure y foodProduction", () => {
    const adminGroups = getInventoryNavigationGroups({
      role: "ADMIN",
      purchasingStructure: "CENTRALIZADA",
      foodProduction: "COCINA_CENTRAL",
    });

    expect(adminGroups).toHaveLength(3);
    for (const g of adminGroups) {
      expect(g.items.length).toBeLessThanOrEqual(6);
    }
    expect(adminGroups[0].items.some((i) => i.badge === "Comisariato")).toBe(true);
    expect(adminGroups[1].items[0].label).toBe("Sugeridos Consolidados");
    expect(adminGroups[2].items.some((i) => i.href === "/dashboard/inventory/audit")).toBe(true);
  });

  it("oculta Auditoría y Reporte Ejecutivo de cadena a GERENTE y Abastecimiento a SUPERVISOR", () => {
    const gerenteGroups = getInventoryNavigationGroups({
      role: "GERENTE",
      purchasingStructure: "POR_SUCURSAL",
      foodProduction: "IN_SITU",
    });
    expect(gerenteGroups.flatMap((g) => g.items).some((i) => i.href === "/dashboard/inventory/audit")).toBe(false);
    expect(gerenteGroups[0].items.some((i) => i.badge === "Comisariato")).toBe(false);

    const supGroups = getInventoryNavigationGroups({
      role: "SUPERVISOR",
      purchasingStructure: "CENTRALIZADA",
      foodProduction: "IN_SITU",
    });
    expect(supGroups).toHaveLength(1);
    expect(supGroups[0].id).toBe("daily");
  });

  it("evalúa semáforo de Food Cost % usando foodCostTargetPercent y foodCostWarnPercent del tenant", () => {
    // Marisquería con target 38% y warn 42%
    const mariscos = { foodCostTargetPercent: "38.00", foodCostWarnPercent: "42.00" };
    expect(evaluateFoodCostStatus(36.5, mariscos)).toBe("HEALTHY");
    expect(evaluateFoodCostStatus(40.0, mariscos)).toBe("WARNING");
    expect(evaluateFoodCostStatus(45.0, mariscos)).toBe("CRITICAL");

    // Defaults (30% / 35%)
    expect(evaluateFoodCostStatus(29.0)).toBe("HEALTHY");
    expect(evaluateFoodCostStatus(33.0)).toBe("WARNING");
    expect(evaluateFoodCostStatus(36.0)).toBe("CRITICAL");
  });
});
