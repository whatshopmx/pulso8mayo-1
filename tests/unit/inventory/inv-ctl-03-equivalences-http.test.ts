/**
 * INV-CTL-03 — rutas HTTP de equivalencias por insumo:
 * GET/POST /api/inventory/products/[id]/equivalences
 * DELETE   /api/inventory/products/[id]/equivalences/[equivalenceId]
 * tenant + permisos, 404 cross-tenant, 400 factor/unidades inválidas, 403 escritura.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";
const EQUIV_ID = "77777777-7777-4777-8777-777777777777";

const mocks = vi.hoisted(() => ({
  user: {
    id: "u-admin",
    role: "ADMIN",
    companyId: "11111111-1111-4111-8111-111111111111",
    branchId: null as string | null,
  },
  tenantId: "11111111-1111-4111-8111-111111111111" as string | null,
  currentItem: null as Record<string, unknown> | null,
  equivalences: [] as Array<Record<string, unknown>>,
  deletedRows: [] as Array<Record<string, unknown>>,
  insertPayload: null as Record<string, unknown> | null,
  insertError: null as unknown,
  tx: null as unknown,
}));

function makeTx() {
  return {
    query: {
      inventoryItems: {
        findFirst: vi.fn(async () => mocks.currentItem),
      },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          orderBy: vi.fn(async () => mocks.equivalences),
        })),
      })),
    })),
    insert: vi.fn(() => ({
      values: vi.fn((values: Record<string, unknown>) => {
        mocks.insertPayload = values;
        return {
          returning: vi.fn(async () => {
            if (mocks.insertError) throw mocks.insertError;
            return [{ id: EQUIV_ID, ...values }];
          }),
        };
      }),
    })),
    delete: vi.fn(() => ({
      where: vi.fn(() => ({
        returning: vi.fn(async () => mocks.deletedRows),
      })),
    })),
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
  requireTenant: async () => ({ id: mocks.tenantId, branchId: null }),
}));

import {
  GET,
  POST,
} from "@/app/api/inventory/products/[id]/equivalences/route";
import { DELETE } from "@/app/api/inventory/products/[id]/equivalences/[equivalenceId]/route";

function postRequest(body: unknown) {
  return new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}/equivalences`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("INV-CTL-03 — GET/POST equivalencias por insumo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = {
      id: "u-admin",
      role: "ADMIN",
      companyId: COMPANY_ID,
      branchId: null,
    };
    mocks.tenantId = COMPANY_ID;
    mocks.currentItem = {
      id: ITEM_ID,
      companyId: COMPANY_ID,
      unit: "KG",
    };
    mocks.equivalences = [
      {
        id: EQUIV_ID,
        companyId: COMPANY_ID,
        itemId: ITEM_ID,
        fromUnit: "CAJA",
        toUnit: "KG",
        factor: "12.500000",
      },
    ];
    mocks.deletedRows = [];
    mocks.insertPayload = null;
    mocks.insertError = null;
    mocks.tx = makeTx();
  });

  it("GET devuelve las equivalencias del insumo propio", async () => {
    const res = await GET(
      new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}/equivalences`),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveLength(1);
    expect(body[0]).toMatchObject({ fromUnit: "CAJA", toUnit: "KG" });
  });

  it("GET devuelve 404 si el insumo es de otra empresa o no existe", async () => {
    mocks.currentItem = null;
    const res = await GET(
      new NextRequest(`http://localhost/api/inventory/products/${ITEM_ID}/equivalences`),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(404);
  });

  it("POST normaliza unidades y guarda el factor con 6 decimales", async () => {
    const res = await POST(
      postRequest({
        fromUnit: "  caja ",
        toUnit: "kg",
        factor: 12.5,
        description: "  Caja de 12.5 kg  ",
      }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(201);
    expect(mocks.insertPayload).toMatchObject({
      companyId: COMPANY_ID,
      itemId: ITEM_ID,
      fromUnit: "CAJA",
      toUnit: "KG",
      factor: "12.500000",
      description: "Caja de 12.5 kg",
    });
  });

  it("POST acepta factor numérico como string y valida > 0 (400)", async () => {
    const ok = await POST(
      postRequest({ fromUnit: "CAJA", toUnit: "KG", factor: "10.5" }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(ok.status).toBe(201);
    expect(mocks.insertPayload?.factor).toBe("10.500000");

    for (const factor of [0, -3, "0", "-1", "abc"]) {
      const bad = await POST(
        postRequest({ fromUnit: "CAJA", toUnit: "KG", factor }),
        { params: Promise.resolve({ id: ITEM_ID }) },
      );
      expect(bad.status).toBe(400);
    }
  });

  it("POST rechaza unidades vacías o iguales con 400", async () => {
    const empty = await POST(
      postRequest({ fromUnit: "   ", toUnit: "KG", factor: 12 }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(empty.status).toBe(400);

    const same = await POST(
      postRequest({ fromUnit: "kg", toUnit: "KG", factor: 12 }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(same.status).toBe(400);
  });

  it("POST devuelve 404 si el insumo no pertenece a la empresa", async () => {
    mocks.currentItem = null;
    const res = await POST(
      postRequest({ fromUnit: "CAJA", toUnit: "KG", factor: 12.5 }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(404);
    expect(mocks.insertPayload).toBeNull();
  });

  it("POST devuelve 409 ante equivalencia duplicada (unique 23505)", async () => {
    mocks.insertError = {
      message: "Failed query",
      cause: { code: "23505", constraint: "inventory_item_equivalences_identity_unique" },
    };
    const res = await POST(
      postRequest({ fromUnit: "CAJA", toUnit: "KG", factor: 12.5 }),
      { params: Promise.resolve({ id: ITEM_ID }) },
    );
    expect(res.status).toBe(409);
  });

  it("EMPLEADO y READONLY reciben 403 al crear equivalencias", async () => {
    for (const role of ["EMPLEADO", "READONLY"] as const) {
      mocks.user = { id: "u-low", role, companyId: COMPANY_ID, branchId: null };
      const res = await POST(
        postRequest({ fromUnit: "CAJA", toUnit: "KG", factor: 12.5 }),
        { params: Promise.resolve({ id: ITEM_ID }) },
      );
      expect(res.status).toBe(403);
    }
  });
});

describe("INV-CTL-03 — DELETE equivalencia por insumo", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = {
      id: "u-admin",
      role: "ADMIN",
      companyId: COMPANY_ID,
      branchId: null,
    };
    mocks.tenantId = COMPANY_ID;
    mocks.currentItem = { id: ITEM_ID, companyId: COMPANY_ID, unit: "KG" };
    mocks.deletedRows = [{ id: EQUIV_ID, itemId: ITEM_ID, companyId: COMPANY_ID }];
    mocks.tx = makeTx();
  });

  function deleteReq() {
    return new NextRequest(
      `http://localhost/api/inventory/products/${ITEM_ID}/equivalences/${EQUIV_ID}`,
      { method: "DELETE" },
    );
  }

  it("elimina la equivalencia propia y devuelve 200", async () => {
    const res = await DELETE(deleteReq(), {
      params: Promise.resolve({ id: ITEM_ID, equivalenceId: EQUIV_ID }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe(EQUIV_ID);
  });

  it("devuelve 404 si la equivalencia es de otra empresa o no existe", async () => {
    mocks.deletedRows = [];
    const res = await DELETE(deleteReq(), {
      params: Promise.resolve({ id: ITEM_ID, equivalenceId: EQUIV_ID }),
    });
    expect(res.status).toBe(404);
  });

  it("permite a SUPERVISOR (inventory.update) pero bloquea EMPLEADO/READONLY (403)", async () => {
    mocks.user = { id: "u-sup", role: "SUPERVISOR", companyId: COMPANY_ID, branchId: null };
    const sup = await DELETE(deleteReq(), {
      params: Promise.resolve({ id: ITEM_ID, equivalenceId: EQUIV_ID }),
    });
    expect(sup.status).toBe(200);

    for (const role of ["EMPLEADO", "READONLY"] as const) {
      mocks.user = { id: "u-low", role, companyId: COMPANY_ID, branchId: null };
      const res = await DELETE(deleteReq(), {
        params: Promise.resolve({ id: ITEM_ID, equivalenceId: EQUIV_ID }),
      });
      expect(res.status).toBe(403);
    }
  });
});
