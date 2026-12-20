import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const ORDER_ID = "33333333-3333-4333-8333-333333333331";

const mocks = vi.hoisted(() => ({
  user: {
    id: "user-ger-1",
    role: "GERENTE",
    name: "Gerente A1",
    email: "ger@a1.test",
    branchId: "22222222-2222-4222-8222-222222222221" as string | null,
  },
  tenant: {
    id: "11111111-1111-4111-8111-111111111111" as string | null,
    branchId: null as string | null,
  },
  getOrderDetail: vi.fn(),
  signConformity: vi.fn(),
  addEvidence: vi.fn(),
  addQuote: vi.fn(),
  submitOrder: vi.fn(),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireAuth: vi.fn(async () => ({ user: mocks.user })),
  requireTenant: vi.fn(async () => mocks.tenant),
}));

vi.mock("@/lib/services/service-order-service", () => ({
  getOrderDetail: mocks.getOrderDetail,
  signConformity: mocks.signConformity,
  addEvidence: mocks.addEvidence,
  addQuote: mocks.addQuote,
  submitOrder: mocks.submitOrder,
}));

import { POST as postConformity } from "@/app/api/service-orders/[id]/conformity/route";
import { POST as postEvidence } from "@/app/api/service-orders/[id]/evidence/route";
import { POST as postQuote } from "@/app/api/service-orders/[id]/quotes/route";
import { POST as postSubmit } from "@/app/api/service-orders/[id]/submit/route";

describe("AF-30 — Service order sub-actions enforce branch scope before mutation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = {
      id: "user-ger-1",
      role: "GERENTE",
      name: "Gerente A1",
      email: "ger@a1.test",
      branchId: BRANCH_A1,
    };
    mocks.tenant = { id: COMPANY_A, branchId: null };
    mocks.getOrderDetail.mockRejectedValue(
      ApiError.forbidden("La orden de servicio pertenece a otra sucursal."),
    );
    mocks.signConformity.mockResolvedValue({ id: ORDER_ID });
    mocks.addEvidence.mockResolvedValue({ id: "ev-1" });
    mocks.addQuote.mockResolvedValue({ id: "q-1" });
    mocks.submitOrder.mockResolvedValue({ order: { id: ORDER_ID } });
  });

  it("blocks cross-branch GERENTE from signing conformity", async () => {
    const res = await postConformity(
      new NextRequest(`http://localhost/api/service-orders/${ORDER_ID}/conformity`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    );
    expect(res.status).toBe(403);
    expect(mocks.signConformity).not.toHaveBeenCalled();
  });

  it("blocks cross-branch GERENTE from adding evidence", async () => {
    const res = await postEvidence(
      new NextRequest(`http://localhost/api/service-orders/${ORDER_ID}/evidence`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "ANTES", url: "https://cdn.example.com/a.jpg" }),
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    );
    expect(res.status).toBe(403);
    expect(mocks.addEvidence).not.toHaveBeenCalled();
  });

  it("blocks cross-branch GERENTE from adding quotes", async () => {
    const res = await postQuote(
      new NextRequest(`http://localhost/api/service-orders/${ORDER_ID}/quotes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: "https://cdn.example.com/q.pdf", amount: 50000 }),
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    );
    expect(res.status).toBe(403);
    expect(mocks.addQuote).not.toHaveBeenCalled();
  });

  it("blocks cross-branch GERENTE from submitting service order", async () => {
    const res = await postSubmit(
      new NextRequest(`http://localhost/api/service-orders/${ORDER_ID}/submit`, {
        method: "POST",
      }),
      { params: Promise.resolve({ id: ORDER_ID }) },
    );
    expect(res.status).toBe(403);
    expect(mocks.submitOrder).not.toHaveBeenCalled();
  });
});
