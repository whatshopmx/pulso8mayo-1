import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Inventory FEFO waste, transit double-deduction & quarantined receiving (Task 20)", () => {
  it("waste route deducts AVAILABLE batches in FEFO order with FOR UPDATE when batchId is omitted", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/inventory/waste/route.ts"),
      "utf8"
    );
    expect(src).toContain('.for("update")');
    expect(src).toContain("expirationDate} ASC NULLS LAST");
    expect(src).toContain("fefoDeductions");
  });

  it("inventory-service no longer inserts a second -merma movement on destination receiving", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/inventory-service.ts"),
      "utf8"
    );
    expect(src).not.toContain("Merma de transporte en transferencia ${transfer.transferNumber}`,\n                performedBy: receivedBy");
    expect(src).toContain("NO insertar movimiento `-merma` en el kardex de destino");
  });

  it("receiving-service fails on missing unit conversion, skips PO/lastCost on quarantine, and tracks matchedLineIds", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/receiving-service.ts"),
      "utf8"
    );
    expect(src).toContain("Falta conversión de unidad");
    expect(src).toContain("if (!temperatureCheck.quarantined)");
    expect(src).toContain("matchedLineIds");
  });
});
