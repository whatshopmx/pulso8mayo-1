import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { db } from "@/lib/db";
import { requireTenantAuth } from "@/lib/api/with-auth";
import { SuggestedOrderService } from "@/lib/services/suggested-order-service";
import { GET, POST } from "@/app/api/inventory/suggested-orders/consolidated/route";
import {
  SUCURSAL_A_1,
  SUCURSAL_B_1,
  adminA,
  gerenteA1,
  type SessionFixture,
} from "../../fixtures/tenant-isolation";

vi.mock("@/lib/db", () => ({
  db: { select: vi.fn() },
}));

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: vi.fn(),
}));

function setAuth(actor: SessionFixture) {
  vi.mocked(requireTenantAuth).mockResolvedValue({
    user: {
      id: actor.id,
      role: actor.role,
      companyId: actor.companyId,
      branchId: actor.branchId,
      email: actor.email,
    },
    tenantId: actor.companyId,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  setAuth(adminA);
  vi.spyOn(SuggestedOrderService, "calculateConsolidated").mockResolvedValue({
    operatingModel: {
      purchasingStructure: "CENTRALIZADA",
      consolidatedEnabled: true,
      managerAuthLimitCents: 100000,
      doubleApprovalThresholdCents: 1000000,
      emergencyPurchaseCapCents: null,
    },
    byBranch: [],
    consolidatedByItem: [],
  });
  vi.spyOn(SuggestedOrderService, "generateConsolidatedPurchaseOrders").mockResolvedValue({
    orders: [],
    transfers: [],
  });
});

describe("INV-REM-13: compras consolidadas multi-sucursal / flujo CEDIS", () => {
  it("rechaza GERENTE con 403 en GET y POST consolidado", async () => {
    setAuth(gerenteA1);
    const resGet = await GET();
    expect(resGet.status).toBe(403);

    const resPost = await POST(
      new NextRequest("http://localhost/api/inventory/suggested-orders/consolidated", {
        method: "POST",
        body: JSON.stringify({
          mode: "PER_BRANCH",
          items: [
            {
              itemId: "00000000-0000-4000-8000-000000000501",
              branchId: SUCURSAL_A_1,
              suggestedQty: 5,
            },
          ],
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resPost.status).toBe(403);
  });

  it("ADMIN consulta el consolidado con purchasingStructure de tenantOperatingConfig", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.operatingModel.purchasingStructure).toBe("CENTRALIZADA");
    expect(body.data.operatingModel.consolidatedEnabled).toBe(true);
  });

  it("POST modo CEDIS rechaza cedisBranchId de otra empresa (400)", async () => {
    vi.mocked(db.select).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    } as never);

    const res = await POST(
      new NextRequest("http://localhost/api/inventory/suggested-orders/consolidated", {
        method: "POST",
        body: JSON.stringify({
          mode: "CEDIS",
          cedisBranchId: SUCURSAL_B_1,
          items: [
            {
              itemId: "00000000-0000-4000-8000-000000000501",
              branchId: SUCURSAL_A_1,
              suggestedQty: 5,
            },
          ],
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(400);
    expect(SuggestedOrderService.generateConsolidatedPurchaseOrders).not.toHaveBeenCalled();
  });
});
