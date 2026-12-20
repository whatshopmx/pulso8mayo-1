import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const BRANCH_A2 = "22222222-2222-4222-8222-222222222222";
const BRANCH_OTHER = "99999999-9999-4999-8999-999999999999";

const mocks = vi.hoisted(() => ({
  user: {
    id: "user-emp",
    role: "EMPLEADO",
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
  },
  tenant: {
    id: "11111111-1111-4111-8111-111111111111" as string | null,
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
  },
  assertBranchOfCompany: vi.fn(),
  insertReturning: vi.fn(),
  historyFindMany: vi.fn(),
  listOrders: vi.fn(),
  createDraft: vi.fn(),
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
  listOrders: mocks.listOrders,
  createDraft: mocks.createDraft,
}));

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      equipmentMaintenanceHistory: { findMany: mocks.historyFindMany },
      branchEquipments: { findFirst: vi.fn(async () => null) },
    },
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        returning: mocks.insertReturning,
      })),
    })),
  },
}));

import { POST as postProvider } from "@/app/api/equipment/providers/route";
import { POST as postCatalog } from "@/app/api/equipment/catalog/route";
import { GET as getUpcoming } from "@/app/api/equipment/maintenance/upcoming/route";
import { GET as getServiceOrders, POST as postServiceOrder } from "@/app/api/service-orders/route";

describe("AF-29 — M08 providers, catalog, upcoming maintenance, and service-orders guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    mocks.tenant = { id: COMPANY_A, branchId: BRANCH_A1 };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.insertReturning.mockResolvedValue([{ id: "row-1" }]);
    mocks.historyFindMany.mockResolvedValue([]);
    mocks.listOrders.mockResolvedValue({ orders: [], total: 0 });
    mocks.createDraft.mockResolvedValue({ id: "so-1" });
  });

  it("blocks EMPLEADO and READONLY from creating equipment providers", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const res = await postProvider(
        new NextRequest("http://localhost/api/equipment/providers", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Proveedor X", providerType: "EXTERNAL" }),
        }),
      );
      expect(res.status).toBe(403);
      expect(mocks.insertReturning).not.toHaveBeenCalled();
    }
  });

  it("blocks EMPLEADO and READONLY from creating equipment catalog items", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const res = await postCatalog(
        new Request("http://localhost/api/equipment/catalog", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Congelador", type: "REFRIGERATION" }),
        }),
      );
      expect(res.status).toBe(403);
      expect(mocks.insertReturning).not.toHaveBeenCalled();
    }
  });

  it("fails closed on upcoming maintenance when a branch-scoped user has no assigned branch", async () => {
    mocks.user = { id: "u-ger-null", role: "GERENTE", branchId: null };
    mocks.tenant = { id: COMPANY_A, branchId: BRANCH_A1 };

    const res = await getUpcoming(
      new NextRequest("http://localhost/api/equipment/maintenance/upcoming?days=30"),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toEqual([]);
    expect(mocks.historyFindMany).not.toHaveBeenCalled();
  });

  it("enforces branch scope and ownership on service-orders GET and POST", async () => {
    // GERENTE of Branch A1 trying to POST service order for Branch A2
    mocks.user = { id: "u-ger", role: "GERENTE", branchId: BRANCH_A1 };
    mocks.tenant = { id: COMPANY_A, branchId: null };
    const crossPost = await postServiceOrder(
      new NextRequest("http://localhost/api/service-orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ branchId: BRANCH_A2, type: "CORRECTIVO" }),
      }),
    );
    expect(crossPost.status).toBe(403);
    expect(mocks.createDraft).not.toHaveBeenCalled();

    // ADMIN passing foreign branchId on GET
    mocks.user = { id: "u-admin", role: "ADMIN", branchId: null };
    mocks.tenant = { id: COMPANY_A, branchId: null };
    mocks.assertBranchOfCompany.mockRejectedValueOnce(
      ApiError.notFound("Sucursal no encontrada para la empresa."),
    );
    const foreignGet = await getServiceOrders(
      new NextRequest(`http://localhost/api/service-orders?branchId=${BRANCH_OTHER}`),
    );
    expect(foreignGet.status).toBe(404);
    expect(mocks.listOrders).not.toHaveBeenCalled();
  });
});
