import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const ORDER_ID = "33333333-3333-4333-8333-333333333331";
const INVOICE_ID = "44444444-4444-4444-8444-444444444441";

const mocks = vi.hoisted(() => ({
  user: {
    id: "user-ger-1",
    role: "GERENTE",
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
  },
  tenant: {
    id: "11111111-1111-4111-8111-111111111111" as string | null,
    branchId: null as string | null,
  },
  assertBranchOfCompany: vi.fn(),
  getOrderDetail: vi.fn(),
  linkInvoice: vi.fn(),
  getEquipmentStats: vi.fn(),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireAuth: vi.fn(async () => ({ user: mocks.user })),
  requireTenant: vi.fn(async () => mocks.tenant),
}));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return {
    ...actual,
    assertBranchOfCompany: mocks.assertBranchOfCompany,
  };
});

vi.mock("@/lib/services/service-order-service", () => ({
  getOrderDetail: mocks.getOrderDetail,
  linkInvoice: mocks.linkInvoice,
}));

vi.mock("@/lib/services/equipment-service", () => ({
  equipmentService: {
    getEquipmentStats: mocks.getEquipmentStats,
  },
}));

import { PATCH as patchLinkInvoice } from "@/app/api/service-orders/[id]/link-invoice/route";
import { GET as getEquipmentStatsRoute } from "@/app/api/equipment/stats/route";

describe("AF-31 — M08 closure: service-order link-invoice scope and equipment/stats RBAC", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "user-ger-1", role: "GERENTE", branchId: BRANCH_A1 };
    mocks.tenant = { id: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.getOrderDetail.mockRejectedValue(
      ApiError.forbidden("La orden de servicio pertenece a otra sucursal."),
    );
    mocks.linkInvoice.mockResolvedValue({ id: ORDER_ID });
    mocks.getEquipmentStats.mockResolvedValue({ total: 10 });
  });

  it("blocks cross-branch GERENTE from linking an invoice to a service order", async () => {
    const res = await patchLinkInvoice(
      new NextRequest(`http://localhost/api/service-orders/${ORDER_ID}/link-invoice`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invoiceId: INVOICE_ID }),
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    );

    expect(res.status).toBe(403);
    expect(mocks.linkInvoice).not.toHaveBeenCalled();
  });

  it("blocks EMPLEADO on equipment/stats", async () => {
    mocks.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    const res = await getEquipmentStatsRoute(
      new NextRequest("http://localhost/api/equipment/stats"),
    );

    expect(res.status).toBe(403);
    expect(mocks.getEquipmentStats).not.toHaveBeenCalled();
  });
});
