import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireTenantAuthMock = vi.fn();

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: (...args: unknown[]) => requireTenantAuthMock(...args),
}));

vi.mock("@/lib/db", () => {
  const db = {
    execute: vi.fn(async () => []),
    transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
    select: vi.fn(() => ({
      from: () => ({
        leftJoin: () => ({
          where: () => ({ orderBy: async () => [] }),
        }),
        innerJoin: () => ({
          where: () => ({ groupBy: async () => [], then: (resolve: (rows: unknown[]) => unknown) => resolve([]) }),
        }),
        where: () => ({ orderBy: async () => [], limit: async () => [{ id: "44444444-4444-4444-8444-444444444444" }] }),
      }),
    })),
    query: {
      suppliers: {
        findFirst: vi.fn(async () => ({ id: "sup-1", companyId: "11111111-1111-4111-8111-111111111111", name: "Prov A" })),
      },
    },
  };
  return { db };
});

vi.mock("@/lib/services/supplier-scorecard-service", () => ({
  SupplierScorecardService: {
    calculateScorecard: vi.fn(async () => ({ score: 95 })),
  },
}));

vi.mock("@/lib/services/purchase-order-service", () => ({
  PurchaseOrderService: {
    getHistoricalAverageCost: vi.fn(async () => 1000),
  },
}));

vi.mock("@/lib/services/inventory-reports-service", () => ({
  InventoryReportsService: {
    getParLevelReport: vi.fn(async () => ({ belowParCount: 0, rows: [] })),
  },
}));

vi.mock("@/lib/services/audit-service", () => ({
  AuditService: { logInventoryAction: vi.fn() },
}));

vi.mock("@/lib/services/accounts-payable-service", () => ({
  updateSupplierPaymentTerms: vi.fn(),
}));

import { GET as listSuppliers, POST as createSupplier } from "@/app/api/inventory/suppliers/route";
import {
  GET as getSupplier,
  PATCH as updateSupplier,
  DELETE as deleteSupplier,
} from "@/app/api/inventory/suppliers/[id]/route";
import {
  GET as listSupplierItems,
  POST as linkSupplierItem,
  DELETE as unlinkSupplierItem,
} from "@/app/api/inventory/suppliers/[id]/items/route";
import { GET as getSupplierMetrics } from "@/app/api/inventory/suppliers/[id]/metrics/route";
import { GET as getSupplierScorecard } from "@/app/api/inventory/suppliers/[id]/scorecard/route";
import { POST as priceCheck } from "@/app/api/inventory/purchase-orders/price-check/route";
import { GET as getSuggestions } from "@/app/api/inventory/purchase-orders/suggestions/route";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const SUPPLIER_ID = "22222222-2222-4222-8222-222222222222";
const ITEM_ID = "33333333-3333-4333-8333-333333333333";
const BRANCH_ID = "44444444-4444-4444-8444-444444444444";

function mockProfile(profile: string | null | undefined, role: "ADMIN" | "OWNER" = "ADMIN") {
  requireTenantAuthMock.mockResolvedValue({
    user: {
      id: "u-1",
      role,
      companyId: COMPANY_ID,
      branchId: null,
      email: "actor@example.invalid",
      functionalProfile: profile,
    },
    tenantId: COMPANY_ID,
    branchId: null,
  });
}

describe("CF-05.g2 — Rutas de proveedores, price-check y suggestions por perfil funcional", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("FINANZAS y RH reciben 403 en todas las rutas de proveedores (incl. items, metrics y scorecard)", async () => {
    for (const denied of ["FINANZAS", "RH", "INVALID", null] as const) {
      mockProfile(denied);
      const params = Promise.resolve({ id: SUPPLIER_ID });

      expect((await listSuppliers(new NextRequest("http://localhost/api/inventory/suppliers"))).status).toBe(403);
      expect(
        (
          await createSupplier(
            new NextRequest("http://localhost/api/inventory/suppliers", {
              method: "POST",
              body: JSON.stringify({ name: "Prov X" }),
            }),
          )
        ).status,
      ).toBe(403);
      expect((await getSupplier(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}`), { params })).status).toBe(403);
      expect(
        (
          await updateSupplier(
            new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}`, {
              method: "PATCH",
              body: JSON.stringify({ name: "Prov Y" }),
            }),
            { params },
          )
        ).status,
      ).toBe(403);
      expect((await deleteSupplier(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}`), { params })).status).toBe(403);
      expect((await listSupplierItems(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/items`), { params })).status).toBe(403);
      expect(
        (
          await linkSupplierItem(
            new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/items`, {
              method: "POST",
              body: JSON.stringify({ itemId: ITEM_ID }),
            }),
            { params },
          )
        ).status,
      ).toBe(403);
      expect((await unlinkSupplierItem(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/items?itemId=${ITEM_ID}`), { params })).status).toBe(403);
      expect((await getSupplierMetrics(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/metrics`), { params })).status).toBe(403);
      expect((await getSupplierScorecard(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/scorecard`), { params })).status).toBe(403);
    }
  });

  it("COMPRAS puede consultar proveedores/scorecard/metrics/items pero NO eliminar proveedores (403)", async () => {
    mockProfile("COMPRAS");
    const params = Promise.resolve({ id: SUPPLIER_ID });

    expect((await listSuppliers(new NextRequest("http://localhost/api/inventory/suppliers"))).status).toBe(200);
    expect((await getSupplier(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}`), { params })).status).toBe(200);
    expect((await listSupplierItems(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/items`), { params })).status).toBe(200);
    expect((await getSupplierMetrics(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/metrics`), { params })).status).toBe(200);
    expect((await getSupplierScorecard(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}/scorecard`), { params })).status).toBe(200);

    // DELETE de proveedor no está concedido a COMPRAS en la matriz CF-05.a
    expect((await deleteSupplier(new NextRequest(`http://localhost/api/inventory/suppliers/${SUPPLIER_ID}`), { params })).status).toBe(403);
  });

  it("price-check y suggestions permiten COMPRAS y FINANZAS (lectura OC), pero deniegan RH e inválidos (403)", async () => {
    for (const allowed of ["COMPRAS", "FINANZAS"] as const) {
      mockProfile(allowed);
      const pcRes = await priceCheck(
        new NextRequest("http://localhost/api/inventory/purchase-orders/price-check", {
          method: "POST",
          body: JSON.stringify({ supplierId: SUPPLIER_ID, items: [{ itemId: ITEM_ID, unitCost: 1100 }] }),
        }),
      );
      expect(pcRes.status).toBe(200);

      const sugRes = await getSuggestions(
        new NextRequest(`http://localhost/api/inventory/purchase-orders/suggestions?branchId=${BRANCH_ID}`),
      );
      expect(sugRes.status).toBe(200);
    }

    for (const denied of ["RH", "INVALID", null] as const) {
      mockProfile(denied);
      const pcRes = await priceCheck(
        new NextRequest("http://localhost/api/inventory/purchase-orders/price-check", {
          method: "POST",
          body: JSON.stringify({ supplierId: SUPPLIER_ID, items: [{ itemId: ITEM_ID, unitCost: 1100 }] }),
        }),
      );
      expect(pcRes.status).toBe(403);

      const sugRes = await getSuggestions(
        new NextRequest(`http://localhost/api/inventory/purchase-orders/suggestions?branchId=${BRANCH_ID}`),
      );
      expect(sugRes.status).toBe(403);
    }
  });
});
