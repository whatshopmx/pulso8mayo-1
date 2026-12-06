import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { mockGetCountRows } = vi.hoisted(() => ({
  mockGetCountRows: vi.fn(),
}));

vi.mock("@/lib/workflows/execution-access", () => ({
  requireExecutionAccess: vi.fn().mockResolvedValue({
    userId: "u-1",
    companyId: "co-1",
    branchId: "b-1",
    role: "GERENTE",
  }),
  assertBranchDestino: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/services/stock-count-service", () => ({
  StockCountService: {
    getCountRows: (...args: unknown[]) => mockGetCountRows(...args),
  },
}));

import { inventoryBatches } from "@/lib/db/schema";
import { GET as getStockCountRows } from "@/app/api/inventory/stock-count/rows/route";

describe("INV-REM-14: vinculación de storageLocations a inventoryBatches y conteo por zona", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetCountRows.mockResolvedValue([]);
  });

  it("declara storageLocationId nullable en inventoryBatches", () => {
    expect(inventoryBatches.storageLocationId).toBeDefined();
    expect(inventoryBatches.storageLocationId.notNull).toBe(false);
  });

  it("propaga storageLocationId desde GET /api/inventory/stock-count/rows a StockCountService.getCountRows", async () => {
    const locId = "11111111-2222-4333-8444-555555555555";
    const req = new NextRequest(
      `http://localhost/api/inventory/stock-count/rows?branchId=b-1&category=PROTEINAS&highValueOnly=false&storageLocationId=${locId}`,
    );
    const res = await getStockCountRows(req);
    expect(res.status).toBe(200);
    expect(mockGetCountRows).toHaveBeenCalledWith("co-1", "b-1", "PROTEINAS", false, locId);
  });

  it("mantiene compatibilidad cuando no se especifica storageLocationId", async () => {
    const req = new NextRequest(
      "http://localhost/api/inventory/stock-count/rows?branchId=b-1&category=PROTEINAS&highValueOnly=true",
    );
    const res = await getStockCountRows(req);
    expect(res.status).toBe(200);
    expect(mockGetCountRows).toHaveBeenCalledWith("co-1", "b-1", "PROTEINAS", true, undefined);
  });
});
