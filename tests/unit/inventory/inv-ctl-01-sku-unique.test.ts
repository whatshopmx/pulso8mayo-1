/**
 * INV-CTL-01 — SKU único por empresa:
 * - helper puro `normalizeSku`
 * - `POST/PATCH /api/inventory/products` normalizan y responden 409 en duplicado
 * - defensa en profundidad: violación 23505 → 409
 * - migración: normaliza blancos a NULL, aborta si hay duplicados, crea índice parcial
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";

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
  insertError: null as unknown,
  updateError: null as unknown,
  tx: null as unknown,
}));

function makeTx() {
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
          returning: vi.fn(async () => {
            if (mocks.insertError) throw mocks.insertError;
            return [{ id: ITEM_ID, ...values }];
          }),
        };
      }),
    })),
    update: vi.fn(() => ({
      set: vi.fn((values: Record<string, unknown>) => {
        mocks.updatePayload = values;
        return {
          where: vi.fn(() => ({
            returning: vi.fn(async () => {
              if (mocks.updateError) throw mocks.updateError;
              return [{ id: ITEM_ID, ...values }];
            }),
          })),
        };
      }),
    })),
    query: {
      inventoryItems: {
        findFirst: vi.fn(async () => ({
          id: ITEM_ID,
          companyId: COMPANY_ID,
          sku: "ABC",
          isHighValue: false,
          lastCost: 100,
        })),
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

import { normalizeSku } from "@/lib/inventory/sku";
import { POST } from "@/app/api/inventory/products/route";
import { PATCH } from "@/app/api/inventory/products/[id]/route";

function jsonRequest(method: string, body: unknown) {
  return new Request("http://localhost/api/inventory/products", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patchRequest(body: unknown) {
  return new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("INV-CTL-01 — normalizeSku", () => {
  it("recorta extremos y convierte vacío/sólo espacios en null", () => {
    expect(normalizeSku("  abc  ")).toBe("abc");
    expect(normalizeSku("ABC")).toBe("ABC");
    expect(normalizeSku("  a b  ")).toBe("a b");
    expect(normalizeSku("")).toBeNull();
    expect(normalizeSku("   ")).toBeNull();
    expect(normalizeSku(null)).toBeNull();
    expect(normalizeSku(undefined)).toBeNull();
  });
});

describe("INV-CTL-01 — POST /api/inventory/products", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = {
      id: "u-admin",
      role: "ADMIN",
      companyId: COMPANY_ID,
      branchId: null,
    };
    mocks.selectRows = [];
    mocks.insertPayload = null;
    mocks.updatePayload = null;
    mocks.insertError = null;
    mocks.updateError = null;
    mocks.tx = makeTx();
  });

  it("recorta el SKU antes de insertar", async () => {
    const res = await POST(
      jsonRequest("POST", { name: "Harina", sku: "  HAR-01  ", unit: "KG" }),
    );
    expect(res.status).toBe(200);
    expect(mocks.insertPayload?.sku).toBe("HAR-01");
    expect(mocks.insertPayload?.companyId).toBe(COMPANY_ID);
  });

  it("permite SKU ausente o null sin chocar con unicidad", async () => {
    const resMissing = await POST(jsonRequest("POST", { name: "Agua", unit: "L" }));
    expect(resMissing.status).toBe(200);
    expect(mocks.insertPayload?.sku).toBeNull();

    const resBlank = await POST(jsonRequest("POST", { name: "Hielo", sku: "   ", unit: "KG" }));
    expect(resBlank.status).toBe(200);
    expect(mocks.insertPayload?.sku).toBeNull();
  });

  it("devuelve 409 con mensaje accionable cuando el SKU normalizado ya existe en la empresa", async () => {
    mocks.selectRows = [{ id: "existing-item" }];
    const res = await POST(
      jsonRequest("POST", { name: "Harina 2", sku: "  abc ", unit: "KG" }),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("abc");
    expect(mocks.insertPayload).toBeNull();
  });

  it("traduce la violación de unicidad de la base (23505, envuelta en cause) a 409", async () => {
    mocks.insertError = {
      message: "Failed query",
      cause: { code: "23505", constraint: "inventory_items_company_sku_unique" },
    };
    const res = await POST(
      jsonRequest("POST", { name: "Harina", sku: " ABC ", unit: "KG" }),
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toContain("ABC");
  });
});

describe("INV-CTL-01 — PATCH /api/inventory/products/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = {
      id: "u-admin",
      role: "ADMIN",
      companyId: COMPANY_ID,
      branchId: null,
    };
    mocks.selectRows = [];
    mocks.insertPayload = null;
    mocks.updatePayload = null;
    mocks.insertError = null;
    mocks.updateError = null;
    mocks.tx = makeTx();
  });

  it("recorta el SKU y actualiza si no hay otro ítem con el mismo SKU", async () => {
    const res = await PATCH(
      patchRequest({ sku: "  NUEVO-SKU " }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(200);
    expect(mocks.updatePayload?.sku).toBe("NUEVO-SKU");
  });

  it("devuelve 409 cuando otro ítem de la empresa ya usa el SKU", async () => {
    mocks.selectRows = [{ id: "otro-item" }];
    const res = await PATCH(
      patchRequest({ sku: "abc" }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(409);
    expect(mocks.updatePayload).toBeNull();
  });

  it("permite limpiar el SKU con null o cadena vacía", async () => {
    const res = await PATCH(
      patchRequest({ sku: "   " }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(200);
    expect(mocks.updatePayload?.sku).toBeNull();
  });

  it("un SKU duplicado detectado por la base (23505) también devuelve 409", async () => {
    mocks.updateError = { cause: { code: "23505" } };
    const res = await PATCH(
      patchRequest({ sku: "DUP" }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(409);
  });
});

describe("INV-CTL-01 — migración y esquema", () => {
  it("la migración normaliza blancos, aborta con mensaje ante duplicados y crea el índice parcial", () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), "drizzle/0219_inventory_sku_unique.sql"),
      "utf8",
    );
    expect(sql).toMatch(/UPDATE public\.inventory_items[\s\S]*SET sku = NULL[\s\S]*btrim\(sku\) = ''/i);
    expect(sql).toMatch(/RAISE EXCEPTION[^\n]*SKU duplicado/i);
    expect(sql).toMatch(/GROUP BY company_id, lower\(btrim\(sku\)\)/i);
    expect(sql).toMatch(/HAVING count\(\*\) > 1/i);
    expect(sql).not.toMatch(/DELETE FROM/i);
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS "inventory_items_company_sku_unique"[\s\S]*lower\(btrim\("sku"\)\)[\s\S]*WHERE[\s\S]*IS NOT NULL/i,
    );
  });

  it("el journal registra la migración posterior a 0218", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "drizzle/meta/_journal.json"), "utf8"),
    );
    const tags: string[] = journal.entries.map((e: { tag: string }) => e.tag);
    expect(tags).toContain("0219_inventory_sku_unique");
    expect(tags.indexOf("0219_inventory_sku_unique")).toBeGreaterThan(
      tags.indexOf("0217_treasury_cash_runs"),
    );
  });
});
