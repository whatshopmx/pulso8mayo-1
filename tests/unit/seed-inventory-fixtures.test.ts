import { describe, expect, it } from "vitest";
import { deriveSeedInventoryAlerts } from "@/scripts/seed-inventory-fixtures";
import { BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA, COMPANY_ID } from "@/scripts/seed-constants";

describe("SA-15 (AUD-08) — Alertas de inventario derivadas de lotes reales", () => {
  const now = new Date("2026-12-01T18:00:00Z");
  const itemsById = new Map([
    ["item-ok", { id: "item-ok", name: "Arroz", minLevel: 10 }],
    ["item-low", { id: "item-low", name: "Pechuga de Pollo", minLevel: 10 }],
    ["item-out", { id: "item-out", name: "Leche Entera", minLevel: 15 }],
    ["item-exp", { id: "item-exp", name: "Crema Ácida", minLevel: 5 }],
    ["item-soon", { id: "item-soon", name: "Queso Oaxaca", minLevel: 5 }],
  ]);

  it("reconcilia exactamente el stock real de lotes con las alertas y no inventa falsos positivos", () => {
    const alerts = deriveSeedInventoryAlerts({
      companyId: COMPANY_ID,
      now,
      itemsById,
      batches: [
        // Stock suficiente (18 >= 10) -> cero alertas
        { id: "b1", branchId: BRANCH_CONDESA, itemId: "item-ok", currentQuantity: "18", expirationDate: new Date("2027-01-15T00:00:00Z") },
        // Bajo stock real (2 + 3 = 5 < 10) -> LOW_STOCK con currentStock = 5
        { id: "b2", branchId: BRANCH_POLANCO, itemId: "item-low", currentQuantity: "2", expirationDate: new Date("2026-12-20T00:00:00Z") },
        { id: "b3", branchId: BRANCH_POLANCO, itemId: "item-low", currentQuantity: "3", expirationDate: new Date("2026-12-25T00:00:00Z") },
        // Agotado real (0) -> OUT_OF_STOCK con currentStock = 0
        { id: "b4", branchId: BRANCH_ROMA, itemId: "item-out", currentQuantity: "0", expirationDate: new Date("2026-12-20T00:00:00Z") },
        // Lote vencido (ayer) -> EXPIRED + OUT_OF_STOCK porque no queda stock usable
        { id: "b5", branchId: BRANCH_POLANCO, itemId: "item-exp", currentQuantity: "4", expirationDate: new Date("2026-11-30T00:00:00Z") },
        // Próximo a vencer en 48h con stock suficiente (8 >= 5) -> sólo EXPIRING_SOON
        { id: "b6", branchId: BRANCH_ROMA, itemId: "item-soon", currentQuantity: "8", expirationDate: new Date("2026-12-03T12:00:00Z") },
      ],
    });

    expect(alerts.find((a) => a.itemId === "item-ok")).toBeUndefined();

    const low = alerts.find((a) => a.itemId === "item-low");
    expect(low?.type).toBe("LOW_STOCK");
    expect(low?.currentStock).toBe(5);

    const out = alerts.find((a) => a.itemId === "item-out");
    expect(out?.type).toBe("OUT_OF_STOCK");
    expect(out?.currentStock).toBe(0);

    const exp = alerts.find((a) => a.itemId === "item-exp" && a.type === "EXPIRED");
    expect(exp?.severity).toBe("CRITICA");
    expect(exp?.batchId).toBe("b5");

    const soon = alerts.find((a) => a.itemId === "item-soon");
    expect(soon?.type).toBe("EXPIRING_SOON");
    expect(soon?.batchId).toBe("b6");
  });
});
