import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { requireAuth, requireTenant } from "@/lib/tenant-context";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";
import { CostingService } from "@/lib/services/costing-service";
import { StockAlertService } from "@/lib/services/stock-alert-service";

import { GET as getExpirations } from "@/app/api/inventory/expirations/route";
import { GET as getDashboard } from "@/app/api/inventory/dashboard/route";
import { GET as getPoSuggestions } from "@/app/api/inventory/purchase-orders/suggestions/route";
import { GET as getCostingRecipe } from "@/app/api/inventory/costing/recipe/[id]/route";
import { GET as getAlerts, POST as postAlerts } from "@/app/api/inventory/alerts/route";

import {
  EMPRESA_A,
  SUCURSAL_A_1,
  SUCURSAL_A_2,
  SUCURSAL_B_1,
  adminA,
  gerenteA1,
  empleadoA1,
  type SessionFixture,
} from "../../fixtures/tenant-isolation";

vi.mock("@/lib/db", () => ({
  db: {
    select: vi.fn(),
    query: { branches: { findMany: vi.fn() } },
  },
}));

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: vi.fn(),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireAuth: vi.fn(),
  requireTenant: vi.fn(),
}));

function setAuth(actor: SessionFixture) {
  const userObj = {
    id: actor.id,
    role: actor.role,
    companyId: actor.companyId,
    branchId: actor.branchId,
    email: actor.email,
  };
  vi.mocked(getSession).mockResolvedValue({ user: userObj, session: { id: "s1" } } as never);
  vi.mocked(requireTenantAuth).mockResolvedValue({
    user: userObj,
    tenantId: actor.companyId,
  } as never);
  vi.mocked(requireAuth).mockResolvedValue({ user: userObj, session: { id: "s1" } } as never);
  vi.mocked(requireTenant).mockResolvedValue({
    id: actor.companyId,
    userId: actor.id,
    branchId: actor.branchId,
  } as never);
}

function mockSelectQueue(responses: Array<unknown[]>) {
  const queue = [...responses];
  vi.mocked(db.select).mockImplementation(() => {
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    const resolve = () => Promise.resolve(rows);
    chain.from = vi.fn().mockReturnValue(chain);
    chain.innerJoin = vi.fn().mockReturnValue(chain);
    chain.leftJoin = vi.fn().mockReturnValue(chain);
    chain.where = vi.fn().mockReturnValue(chain);
    chain.orderBy = vi.fn().mockReturnValue(chain);
    chain.limit = vi.fn().mockImplementation(resolve);
    chain.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      resolve().then(onFulfilled, onRejected);
    return chain as never;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setAuth(adminA);
  vi.spyOn(SuggestedOrderService, "calculate").mockResolvedValue([
    {
      itemId: "item-1",
      itemName: "Pollo",
      sku: "POL-01",
      currentStock: 2,
      inTransitQty: 0,
      minLevel: 10,
      maxLevel: 30,
      leadTimeDays: 1,
      avgDailyConsumption: 2,
      reorderPoint: 12,
      suggestedQty: 10,
      supplierId: null,
      supplierName: null,
      unitCostCents: 10000,
    },
  ]);
  vi.spyOn(CostingService, "getRecipeCostDetail").mockResolvedValue({
    recipeId: "00000000-0000-4000-8000-000000000101",
    recipeName: "Tacos",
    unitCostCents: 2500,
    priceSellingCents: 9500,
    foodCostPercent: 26.32,
    marginPercent: 73.68,
    items: [],
  });
  vi.spyOn(StockAlertService, "checkStockLevels").mockResolvedValue([]);
  vi.spyOn(StockAlertService, "sendAlerts").mockResolvedValue({ sent: 0, failed: 0 });
  vi.spyOn(StockAlertService, "getLowStockItems").mockResolvedValue([]);
  vi.spyOn(StockAlertService, "getOutOfStockItems").mockResolvedValue([]);
  vi.spyOn(StockAlertService, "getExpiringSoonItems").mockResolvedValue([]);
  vi.spyOn(StockAlertService, "getExpiredItems").mockResolvedValue([]);
});

describe("INV-REM-01: aislamiento multi-tenant e IDOR en 5 endpoints de inventario", () => {
  it("GET /api/inventory/expirations rechaza sucursal de otra empresa", async () => {
    mockSelectQueue([[]]); // assertBranchOfCompany -> vacía
    const req = new NextRequest(`http://localhost/api/inventory/expirations?branchId=${SUCURSAL_B_1}`);
    const res = await getExpirations(req);
    expect(res.status).toBe(400);
  });

  it("GET /api/inventory/expirations calcula estimatedLoss real en centavos y acota a la empresa", async () => {
    const expDate = new Date(Date.now() + 2 * 86400000);
    mockSelectQueue([
      [{ id: SUCURSAL_A_1 }], // assertBranchOfCompany
      [
        {
          id: "batch-1",
          lotNumber: "L-1",
          currentQuantity: "2.5000",
          unitCost: 10000,
          expirationDate: expDate,
          status: "AVAILABLE",
          branchName: "Sucursal A1",
          itemName: "Arrachera",
          itemId: "item-1",
          unit: "KG",
          averageCost: 9500,
          lastCost: 10000,
          standardCost: 9000,
        },
      ],
    ]);
    const req = new NextRequest(`http://localhost/api/inventory/expirations?branchId=${SUCURSAL_A_1}`);
    const res = await getExpirations(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.summary.estimatedLoss).toBe(25000);
    expect(body.items[0].estimatedLossCents).toBe(25000);
  });

  it("GET /api/inventory/dashboard rechaza branchId de otra empresa", async () => {
    mockSelectQueue([[]]); // assertBranchOfCompany -> vacía
    const req = new NextRequest(`http://localhost/api/inventory/dashboard?branchId=${SUCURSAL_B_1}`);
    const res = await getDashboard(req);
    expect(res.status).toBe(400);
  });

  it("GET /api/inventory/purchase-orders/suggestions rechaza branchId ajeno", async () => {
    mockSelectQueue([[]]); // assertBranchOfCompany -> vacía
    const req = new NextRequest(
      `http://localhost/api/inventory/purchase-orders/suggestions?branchId=${SUCURSAL_B_1}`,
    );
    const res = await getPoSuggestions(req);
    expect(res.status).toBe(400);
    expect(SuggestedOrderService.calculate).not.toHaveBeenCalled();
  });

  it("GET /api/inventory/purchase-orders/suggestions fija al GERENTE a su propia sucursal", async () => {
    setAuth(gerenteA1);
    mockSelectQueue([[{ id: SUCURSAL_A_1 }]]); // assertBranchOfCompany para SUCURSAL_A_1
    const req = new NextRequest(
      `http://localhost/api/inventory/purchase-orders/suggestions?branchId=${SUCURSAL_A_2}`,
    );
    const res = await getPoSuggestions(req);
    expect(res.status).toBe(200);
    expect(SuggestedOrderService.calculate).toHaveBeenCalledWith(EMPRESA_A, SUCURSAL_A_1);
    const body = await res.json();
    expect(body.data.suggestions[0].suggestedOrderQty).toBe(10);
  });

  it("GET /api/inventory/costing/recipe/[id] rechaza sucursal ajena y receta ajena", async () => {
    const recipeId = "00000000-0000-4000-8000-000000000101";
    mockSelectQueue([[]]); // assertBranchOfCompany falla
    const resBranch = await getCostingRecipe(
      new NextRequest(`http://localhost/api/inventory/costing/recipe/${recipeId}?branchId=${SUCURSAL_B_1}`),
      { params: Promise.resolve({ id: recipeId }) },
    );
    expect(resBranch.status).toBe(400);
    expect(CostingService.getRecipeCostDetail).not.toHaveBeenCalled();

    // Sucursal propia pero receta de otra empresa -> 404
    mockSelectQueue([[{ id: SUCURSAL_A_1 }], []]);
    const resRecipe = await getCostingRecipe(
      new NextRequest(`http://localhost/api/inventory/costing/recipe/${recipeId}?branchId=${SUCURSAL_A_1}`),
      { params: Promise.resolve({ id: recipeId }) },
    );
    expect(resRecipe.status).toBe(404);
    expect(CostingService.getRecipeCostDetail).not.toHaveBeenCalled();
  });

  it("POST /api/inventory/alerts rechaza EMPLEADO (403) y branchId de otra empresa (400)", async () => {
    setAuth(empleadoA1);
    const resEmp = await postAlerts(
      new NextRequest(`http://localhost/api/inventory/alerts?branchId=${SUCURSAL_A_1}`, { method: "POST" }),
    );
    expect(resEmp.status).toBe(403);
    expect(StockAlertService.checkStockLevels).not.toHaveBeenCalled();

    setAuth(adminA);
    mockSelectQueue([[]]); // assertBranchOfCompany falla para SUCURSAL_B_1
    const resCross = await postAlerts(
      new NextRequest(`http://localhost/api/inventory/alerts?branchId=${SUCURSAL_B_1}`, { method: "POST" }),
    );
    expect(resCross.status).toBe(400);
    expect(StockAlertService.checkStockLevels).not.toHaveBeenCalled();
  });

  it("GET /api/inventory/alerts fija GERENTE a su propia sucursal y permite lectura", async () => {
    setAuth(gerenteA1);
    mockSelectQueue([[{ id: SUCURSAL_A_1 }]]);
    const res = await getAlerts(
      new NextRequest(`http://localhost/api/inventory/alerts?branchId=${SUCURSAL_A_2}`),
    );
    expect(res.status).toBe(200);
    expect(StockAlertService.getLowStockItems).toHaveBeenCalledWith(SUCURSAL_A_1);
    expect(EMPRESA_A).toBeTruthy();
  });
});
