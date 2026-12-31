import { describe, expect, it } from "vitest";
import {
  classifyInventoryAbc,
  filterItemsForCountCadence,
} from "@/lib/inventory/abc-classification";

describe("QSR Slice 2 — Clasificación ABC de 3 niveles y cadencia de conteo", () => {
  const catalog = [
    { id: "ribeye", name: "Rib Eye", periodCostCents: 350_000, isHighValue: true },
    { id: "pollo", name: "Pechuga de Pollo", periodCostCents: 200_000, isHighValue: true },
    { id: "queso", name: "Queso Manchego", periodCostCents: 150_000, isHighValue: true },
    { id: "pan", name: "Pan Brioche", periodCostCents: 100_000, isHighValue: false },
    { id: "aceite", name: "Aceite Vegetal", periodCostCents: 80_000, isHighValue: false },
    { id: "salsa", name: "Salsa Madre", periodCostCents: 60_000, isHighValue: false },
    { id: "cloro", name: "Cloro", periodCostCents: 30_000, isHighValue: false },
    { id: "servilletas", name: "Servilletas", periodCostCents: 30_000, isHighValue: false },
  ];

  it("separa automáticamente Críticos diarios (A_CRITICAL), Alto giro semanal (B_HIGH_TURN) y General mensual (C_GENERAL)", () => {
    const classified = classifyInventoryAbc(catalog, { maxDailyCritical: 5 });

    const daily = filterItemsForCountCadence(classified, "DAILY");
    const weekly = filterItemsForCountCadence(classified, "WEEKLY");
    const monthly = filterItemsForCountCadence(classified, "MONTHLY");

    // Top proteínas (35% + 20% = 55% <= 60%) -> A_CRITICAL (diario)
    expect(daily.map((c) => c.item.id)).toEqual(["ribeye", "pollo"]);
    // Semanal incluye A_CRITICAL + B_HIGH_TURN (hasta 80%: queso + pan)
    expect(weekly.map((c) => c.item.id)).toEqual(["ribeye", "pollo", "queso", "pan"]);
    // Mensual incluye los 8 SKUs del almacén
    expect(monthly).toHaveLength(8);
  });

  it("respeta explicitClass y retrocompatibilidad con isHighValue sin exceder maxDailyCritical", () => {
    const classified = classifyInventoryAbc(
      [
        { id: "vasos", name: "Vasos 16oz", periodCostCents: 5_000, explicitClass: "A_CRITICAL" },
        { id: "tequila", name: "Tequila Reposado", periodCostCents: 0, isHighValue: true },
        { id: "jabon", name: "Jabón manos", periodCostCents: 1_000, isHighValue: false },
      ],
      { maxDailyCritical: 1 },
    );

    expect(classified.find((c) => c.item.id === "vasos")?.abcClass).toBe("A_CRITICAL");
    expect(classified.find((c) => c.item.id === "tequila")?.abcClass).toBe("B_HIGH_TURN");
    expect(classified.find((c) => c.item.id === "jabon")?.abcClass).toBe("C_GENERAL");
  });
});
