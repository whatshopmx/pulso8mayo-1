import { describe, expect, it } from "vitest";
import {
  buildBatchLabelPayload,
  buildBatchLabelQrPayload,
} from "@/lib/inventory/batch-label";

const BATCH_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("INV-CTL-07: payload puro de etiqueta QR de lote", () => {
  it("arma una etiqueta completa y determinista con QR relativo al detalle autenticado", () => {
    const batch = {
      id: BATCH_ID,
      lotNumber: "  LOT-2027-001  ",
      expirationDate: new Date("2027-06-30T00:00:00.000Z"),
      receivedAt: new Date("2027-05-01T15:30:00.000Z"),
      initialQuantity: "12.5000",
      currentQuantity: "10.0000",
    };
    const item = { name: "Pechuga de pollo", sku: " POLLO-01 ", unit: "KG" };
    const branch = { name: " Sucursal Centro " };

    const first = buildBatchLabelPayload(batch, item, branch);
    const second = buildBatchLabelPayload(batch, item, branch);

    expect(first).toEqual(second);
    expect(first).toEqual({
      batchId: BATCH_ID,
      qrPayload: `/dashboard/inventory/lotes?batchId=${BATCH_ID}`,
      itemName: "Pechuga de pollo",
      sku: "POLLO-01",
      lotNumber: "LOT-2027-001",
      lotNumberLabel: "LOT-2027-001",
      expirationDate: "2027-06-30",
      expirationLabel: "2027-06-30",
      receivedAt: "2027-05-01T15:30:00.000Z",
      receivedAtLabel: "2027-05-01",
      branchName: "Sucursal Centro",
      quantity: 12.5,
      unit: "KG",
      quantityLabel: "12.5 KG",
    });
  });

  it("el QR contiene sólo la ruta relativa al lote, sin costos ni datos sensibles", () => {
    const qr = buildBatchLabelQrPayload(BATCH_ID);
    expect(qr).toBe(`/dashboard/inventory/lotes?batchId=${BATCH_ID}`);
    expect(qr.startsWith("/")).toBe(true);
    expect(qr).not.toMatch(/https?:\/\//i);
    expect(qr).not.toMatch(/cost|precio|price|supplier|proveedor|@/i);

    const label = buildBatchLabelPayload(
      {
        id: BATCH_ID,
        lotNumber: "L-1",
        expirationDate: "2027-12-31",
        receivedAt: "2027-01-05T10:00:00.000Z",
        initialQuantity: "4",
        currentQuantity: "4",
      },
      { name: "Queso", sku: "Q-1", unit: "KG" },
      { name: "Matriz" },
    );
    expect(label.qrPayload).toBe(qr);
    // El payload expuesto tampoco incluye costos.
    expect(Object.keys(label)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/cost/i)]),
    );
  });

  it("tolera lote sin caducidad, sin lote y sin SKU mostrando etiquetas legibles", () => {
    const label = buildBatchLabelPayload(
      {
        id: BATCH_ID,
        lotNumber: "   ",
        expirationDate: null,
        receivedAt: null,
        initialQuantity: 0,
        currentQuantity: "3.2500",
      },
      { name: "  Cloro  ", sku: "", unit: "" },
      { name: null },
    );

    expect(label.itemName).toBe("Cloro");
    expect(label.sku).toBeNull();
    expect(label.lotNumber).toBeNull();
    expect(label.lotNumberLabel).toBe("Sin lote");
    expect(label.expirationDate).toBeNull();
    expect(label.expirationLabel).toBe("Sin caducidad");
    expect(label.receivedAt).toBeNull();
    expect(label.receivedAtLabel).toBe("Sin fecha");
    expect(label.branchName).toBeNull();
    expect(label.unit).toBe("UNIT");
    expect(label.quantity).toBe(3.25);
    expect(label.quantityLabel).toBe("3.25 UNIT");
  });

  it("acepta cantidad explícita en opciones y redondea a 4 decimales", () => {
    const base = {
      id: BATCH_ID,
      initialQuantity: "10",
      currentQuantity: "7",
    };
    const item = { name: "Aceite", unit: "L" };
    const branch = { name: "Centro" };

    expect(buildBatchLabelPayload(base, item, branch).quantity).toBe(10);
    expect(
      buildBatchLabelPayload(base, item, branch, { quantity: "0.33335" }).quantity,
    ).toBe(0.3334);
    expect(buildBatchLabelPayload(base, item, branch, { quantity: 0 }).quantity).toBe(0);
    expect(
      buildBatchLabelPayload(
        { ...base, initialQuantity: null, currentQuantity: "7.5" },
        item,
        branch,
      ).quantity,
    ).toBe(7.5);
  });

  it("normaliza fechas inválidas a null sin romper la etiqueta", () => {
    const label = buildBatchLabelPayload(
      {
        id: BATCH_ID,
        expirationDate: "no-es-fecha",
        receivedAt: "2027-02-30T00:00:00.000Z",
        initialQuantity: "1",
      },
      { name: "Insumo", unit: "KG" },
      { name: "Sucursal" },
    );
    expect(label.expirationDate).toBeNull();
    expect(label.expirationLabel).toBe("Sin caducidad");
    expect(label.receivedAt).toBeNull();
    expect(label.receivedAtLabel).toBe("Sin fecha");
  });

  it("exige un id de lote no vacío", () => {
    expect(() => buildBatchLabelQrPayload("   ")).toThrow();
    expect(() =>
      buildBatchLabelPayload(
        { id: "" },
        { name: "Insumo", unit: "KG" },
        { name: "Sucursal" },
      ),
    ).toThrow();
  });
});
