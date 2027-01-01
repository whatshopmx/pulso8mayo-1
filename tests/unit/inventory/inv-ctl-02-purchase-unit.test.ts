/**
 * INV-CTL-02 — unidad de compra/consumo con factor por insumo:
 * - helper puro de normalización, factor efectivo y validación del par
 * - recepción convierte por unidad de compra con convertReceivedAmount
 * - POST/PATCH /api/inventory/products exponen y validan los campos
 * - migración/esquema
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const BRANCH_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";
const SUPPLIER_ID = "55555555-5555-4555-8555-555555555555";
const REPORT_ID = "66666666-6666-4666-8666-666666666666";

const mocks = vi.hoisted(() => ({
  user: {
    id: "u-admin",
    role: "ADMIN",
    companyId: "11111111-1111-4111-8111-111111111111",
    branchId: null as string | null,
  },
  selectRows: [] as Array<{ id: string }>,
  insertPayload: null as Record<string, unknown> | null,
  updatePayload: null as Record<string, unknown> | null,
  tx: null as unknown,
  currentItem: null as Record<string, unknown> | null,
  // recepción
  receivingBatchInput: null as Record<string, unknown> | null,
  receivingBatchMovement: null as Record<string, unknown> | null,
  receivingLineValues: null as Record<string, unknown> | null,
  convertMock: vi.fn(),
  getItemMock: vi.fn(),
}));

function makeHttpTx() {
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => mocks.selectRows),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: Record<string, unknown>) => {
        mocks.insertPayload = values;
        return {
          returning: vi.fn(async () => [{ id: ITEM_ID, ...values }]),
        };
      }),
    })),
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => {
        mocks.updatePayload = values;
        return {
          where: vi.fn(() => ({
            returning: vi.fn(async () => [{ id: ITEM_ID, ...values }]),
          })),
        };
      }),
    })),
    query: {
      inventoryItems: {
        findFirst: vi.fn(async () => mocks.currentItem),
      },
    },
  };
}

vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: async (
    _scope: unknown,
    fn: (tx: unknown) => Promise<unknown>,
  ) => fn(mocks.tx),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: mocks.user }),
  requireTenant: async () => ({ id: mocks.user.companyId, branchId: null }),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(() => ({
      from: () => ({ where: () => ({ limit: async () => [] }) }),
    })),
    insert: vi.fn(),
    update: vi.fn(),
    transaction: vi.fn(),
  },
}));

vi.mock("@/lib/services/inventory-service", () => ({
  InventoryService: {
    getItem: (...args: unknown[]) => mocks.getItemMock(...args),
    ensureOpenPeriod: vi.fn(async () => undefined),
    createReceivingBatch: vi.fn(async (batchData: Record<string, unknown>, movement: Record<string, unknown>) => {
      mocks.receivingBatchInput = batchData;
      mocks.receivingBatchMovement = movement;
      return { batch: { id: "batch-1", lotNumber: "L1", expirationDate: null }, movement: { id: "movement-1" } };
    }),
    updateItem: vi.fn(),
  },
}));

vi.mock("@/lib/services/audit-service", () => ({
  AuditService: { logInventoryAction: vi.fn() },
}));
vi.mock("@/lib/services/purchase-order-service", () => ({
  PurchaseOrderService: { recordReceivedQuantity: vi.fn() },
}));
vi.mock("@/lib/services/unit-conversion-service", () => ({
  UnitConversionService: { convert: (...args: unknown[]) => mocks.convertMock(...args) },
}));
vi.mock("@/lib/services/invoice-matching-service", () => ({
  InvoiceMatchingService: { perform3WayMatch: vi.fn() },
}));
vi.mock("@/lib/services/stock-alert-service", () => ({
  StockAlertService: { checkPriceIncrease: vi.fn() },
}));
vi.mock("@/lib/services/supplier-claim-service", () => ({
  SupplierClaimService: { createClaim: vi.fn() },
}));
vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: { sendNotification: vi.fn() },
}));
vi.mock("@/lib/services/accounting/expense-adapter", () => ({
  isAccountingPostingEnabled: () => false,
}));
vi.mock("@/lib/services/accounting/purchase-adapter", () => ({
  capturePurchaseReceiptIn: vi.fn(),
}));
vi.mock("@/lib/services/sale-shortfall-service", () => ({
  reconcileShortfallsForReceivedBatch: vi.fn(async () => ({ reconciledQuantity: 0 })),
}));

import {
  effectivePurchaseUnitFactor,
  formatPurchaseEquivalent,
  formatPurchasePackLabel,
  formatUnitLabel,
  normalizeUnitLabel,
  parsePurchaseUnitConfig,
  sameUnit,
} from "@/lib/inventory/purchase-unit";
import { POST } from "@/app/api/inventory/products/route";
import { PATCH } from "@/app/api/inventory/products/[id]/route";
import { processReceiving } from "@/lib/services/receiving-service";
import { receivingReports, receivingReportItems } from "@/lib/db/schema";

function makeReceivingTx() {
  return {
    execute: vi.fn(async () => undefined),
    select: vi.fn(() => ({ from: vi.fn(() => ({ where: vi.fn(async () => []) })) })),
    insert: vi.fn((table: unknown) => {
      if (table === receivingReports) {
        return {
          values: vi.fn(() => ({
            returning: vi.fn(async () => [{ id: REPORT_ID, receivedAt: new Date() }]),
          })),
        };
      }
      if (table === receivingReportItems) {
        return {
          values: vi.fn(async (values: Record<string, unknown>) => {
            mocks.receivingLineValues = values;
          }),
        };
      }
      return { values: vi.fn(async () => undefined) };
    }),
    update: vi.fn(() => ({
      set: vi.fn(() => ({ where: vi.fn(async () => []) })),
    })),
  };
}

describe("INV-CTL-02 — helper de unidad de compra", () => {
  it("normaliza etiquetas y compara sin distinguir mayúsculas/espacios", () => {
    expect(normalizeUnitLabel("  caja ")).toBe("CAJA");
    expect(normalizeUnitLabel("   ")).toBeNull();
    expect(normalizeUnitLabel(null)).toBeNull();
    expect(sameUnit(" caja", "CAJA ")).toBe(true);
    expect(sameUnit("CAJA", "KG")).toBe(false);
    expect(sameUnit("", "CAJA")).toBe(false);
  });

  it("factor efectivo es 1 cuando no hay unidad de compra", () => {
    expect(effectivePurchaseUnitFactor({})).toBe(1);
    expect(effectivePurchaseUnitFactor({ purchaseUnit: null, purchaseUnitFactor: null })).toBe(1);
    expect(effectivePurchaseUnitFactor({ purchaseUnit: "CAJA", purchaseUnitFactor: "12.500000" })).toBe(12.5);
    expect(effectivePurchaseUnitFactor({ purchaseUnit: "CAJA", purchaseUnitFactor: "0" })).toBe(1);
  });

  it("parsePurchaseUnitConfig acepta ambos o ninguno y rechaza combinaciones inválidas", () => {
    expect(parsePurchaseUnitConfig(null, null)).toEqual({
      ok: true,
      purchaseUnit: null,
      purchaseUnitFactor: null,
    });
    expect(parsePurchaseUnitConfig("  ", "")).toEqual({
      ok: true,
      purchaseUnit: null,
      purchaseUnitFactor: null,
    });
    expect(parsePurchaseUnitConfig(" CAJA ", 12.5)).toEqual({
      ok: true,
      purchaseUnit: "CAJA",
      purchaseUnitFactor: "12.500000",
    });
    expect(parsePurchaseUnitConfig("CAJA", "abc").ok).toBe(false);
    expect(parsePurchaseUnitConfig("CAJA", 0).ok).toBe(false);
    expect(parsePurchaseUnitConfig("CAJA", -1).ok).toBe(false);
    expect(parsePurchaseUnitConfig("CAJA", null).ok).toBe(false);
    expect(parsePurchaseUnitConfig(null, 12.5).ok).toBe(false);
    expect(parsePurchaseUnitConfig("  ", 12.5).ok).toBe(false);
  });

  it("formatea etiquetas de unidad, empaque de compra y equivalente", () => {
    expect(formatUnitLabel("KG")).toBe("KG");
    expect(formatUnitLabel("  ")).toBe("unidades");
    expect(formatUnitLabel(null)).toBe("unidades");

    expect(
      formatPurchasePackLabel({ unit: "PIEZA", purchaseUnit: "CAJA", purchaseUnitFactor: "12.000000" }),
    ).toBe("CAJA (12 PIEZA)");
    expect(
      formatPurchasePackLabel({ unit: "KG", purchaseUnit: "BULTO", purchaseUnitFactor: 12.5 }),
    ).toBe("BULTO (12.5 KG)");
    expect(
      formatPurchasePackLabel({ unit: "KG", purchaseUnit: null, purchaseUnitFactor: null }),
    ).toBeNull();
    expect(
      formatPurchasePackLabel({ unit: "KG", purchaseUnit: "KG", purchaseUnitFactor: 1 }),
    ).toBeNull();

    expect(
      formatPurchaseEquivalent(24, { unit: "PIEZA", purchaseUnit: "CAJA", purchaseUnitFactor: "12" }),
    ).toBe("2 CAJA");
    expect(
      formatPurchaseEquivalent(18.75, { unit: "KG", purchaseUnit: "BULTO", purchaseUnitFactor: 12.5 }),
    ).toBe("1.5 BULTO");
    expect(
      formatPurchaseEquivalent(0, { unit: "PIEZA", purchaseUnit: "CAJA", purchaseUnitFactor: 12 }),
    ).toBeNull();
  });
});

describe("INV-CTL-02 — POST/PATCH /api/inventory/products", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "u-admin", role: "ADMIN", companyId: COMPANY_ID, branchId: null };
    mocks.selectRows = [];
    mocks.insertPayload = null;
    mocks.updatePayload = null;
    mocks.tx = makeHttpTx();
    mocks.currentItem = {
      id: ITEM_ID,
      companyId: COMPANY_ID,
      purchaseUnit: null,
      purchaseUnitFactor: null,
      isHighValue: false,
      lastCost: null,
    };
  });

  it("POST expone y persiste purchaseUnit/purchaseUnitFactor normalizados", async () => {
    const res = await POST(new Request("http://localhost/api/inventory/products", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Harina",
        unit: "KG",
        purchaseUnit: " CAJA ",
        purchaseUnitFactor: 12.5,
      }),
    }));
    expect(res.status).toBe(200);
    expect(mocks.insertPayload?.purchaseUnit).toBe("CAJA");
    expect(mocks.insertPayload?.purchaseUnitFactor).toBe("12.500000");
  });

  it("POST devuelve 400 si falta factor, factor <= 0 o unidad de compra vacía con factor", async () => {
    const bodies = [
      { name: "Harina", unit: "KG", purchaseUnit: "CAJA" },
      { name: "Harina", unit: "KG", purchaseUnit: "CAJA", purchaseUnitFactor: 0 },
      { name: "Harina", unit: "KG", purchaseUnit: "   ", purchaseUnitFactor: 12 },
      { name: "Harina", unit: "KG", purchaseUnitFactor: 12 },
    ];
    for (const body of bodies) {
      const res = await POST(new Request("http://localhost/api/inventory/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }));
      expect(res.status).toBe(400);
    }
    expect(mocks.insertPayload).toBeNull();
  });

  it("PATCH acepta el par completo y valida contra valores existentes", async () => {
    const ok = await PATCH(
      new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaseUnit: "CAJA", purchaseUnitFactor: 12.5 }),
      }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(ok.status).toBe(200);
    expect(mocks.updatePayload?.purchaseUnit).toBe("CAJA");
    expect(mocks.updatePayload?.purchaseUnitFactor).toBe("12.500000");

    mocks.currentItem = {
      id: ITEM_ID,
      companyId: COMPANY_ID,
      purchaseUnit: "CAJA",
      purchaseUnitFactor: "12.500000",
      isHighValue: false,
      lastCost: null,
    };
    const partialOnlyUnit = await PATCH(
      new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaseUnit: "BULTO" }),
      }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(partialOnlyUnit.status).toBe(200);
    expect(mocks.updatePayload?.purchaseUnit).toBe("BULTO");
    expect(mocks.updatePayload?.purchaseUnitFactor).toBe("12.500000");

    const invalid = await PATCH(
      new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purchaseUnitFactor: 0 }),
      }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(invalid.status).toBe(400);
  });
});

describe("INV-CTL-02 — recepción convierte por unidad de compra", () => {
  const actor = { user: { id: "actor", companyId: COMPANY_ID }, branchId: BRANCH_ID };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.tx = makeReceivingTx();
    mocks.receivingBatchInput = null;
    mocks.receivingBatchMovement = null;
    mocks.receivingLineValues = null;
    mocks.convertMock.mockReset();
    mocks.getItemMock.mockResolvedValue({
      id: ITEM_ID,
      name: "Harina",
      unit: "KG",
      purchaseUnit: "CAJA",
      purchaseUnitFactor: "12.500000",
      storageType: null,
      lastCost: 100,
      supplierId: null,
    });
  });

  it("recibir 2 CAJA a $500.00 con factor 12.5 produce 25 KG a 4000 centavos/kg y total 100000", async () => {
    const result = await processReceiving(actor, {
      supplierId: SUPPLIER_ID,
      items: [{ itemId: ITEM_ID, quantity: 2, unit: "CAJA", unitCost: 500 }],
    });

    expect(result.totalItems).toBe(1);
    expect(mocks.convertMock).not.toHaveBeenCalled();
    expect(mocks.receivingBatchInput?.initialQuantity).toBe("25");
    expect(mocks.receivingBatchInput?.unitCost).toBe(4000);
    expect((mocks.receivingBatchInput?.supplierBatchInfo as Record<string, unknown>).conversionFactor).toBe(12.5);
    expect(mocks.receivingBatchMovement?.quantityChange).toBe(25);
    expect(mocks.receivingLineValues?.receivedQuantity).toBe("25.0000");
    expect(mocks.receivingLineValues?.unitCost).toBe(4000);
    expect(mocks.receivingLineValues?.lineTotal).toBe(100000);
  });

  it("compara la unidad de compra sin distinguir mayúsculas ni espacios", async () => {
    await processReceiving(actor, {
      supplierId: SUPPLIER_ID,
      items: [{ itemId: ITEM_ID, quantity: 1, unit: "  caja ", unitCost: 500 }],
    });
    expect(mocks.convertMock).not.toHaveBeenCalled();
    expect(mocks.receivingBatchInput?.initialQuantity).toBe("12.5");
    expect(mocks.receivingLineValues?.lineTotal).toBe(50000);
  });

  it("si la unidad recibida no es la de compra usa UnitConversionService y conserva el error 400 si falta", async () => {
    mocks.getItemMock.mockResolvedValue({
      id: ITEM_ID,
      name: "Harina",
      unit: "KG",
      purchaseUnit: "CAJA",
      purchaseUnitFactor: "12.5",
      storageType: null,
      lastCost: 100,
      supplierId: null,
    });
    mocks.convertMock.mockResolvedValue(null);
    await expect(
      processReceiving(actor, {
        supplierId: SUPPLIER_ID,
        items: [{ itemId: ITEM_ID, quantity: 2, unit: "L", unitCost: 10 }],
      }),
    ).rejects.toThrow(/Falta conversión de unidad/);
    expect(mocks.convertMock).toHaveBeenCalledWith(2, "L", "KG", COMPANY_ID);

    mocks.convertMock.mockResolvedValue(4);
    await processReceiving(actor, {
      supplierId: SUPPLIER_ID,
      items: [{ itemId: ITEM_ID, quantity: 2, unit: "L", unitCost: 10 }],
    });
    expect(mocks.receivingBatchInput?.initialQuantity).toBe("4");
    expect(mocks.receivingLineValues?.lineTotal).toBe(2000);
  });
});

describe("INV-CTL-02 — migración y esquema", () => {
  it("migración agrega columnas nullables con check de par y factor > 0", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "drizzle/0220_inventory_purchase_unit.sql"),
      "utf8",
    );
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS purchase_unit text/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS purchase_unit_factor numeric\(12,6\)/i);
    expect(sql).toMatch(/CHECK[\s\S]*purchase_unit IS NULL AND purchase_unit_factor IS NULL/i);
    expect(sql).toMatch(/purchase_unit_factor > 0/i);
  });
});
