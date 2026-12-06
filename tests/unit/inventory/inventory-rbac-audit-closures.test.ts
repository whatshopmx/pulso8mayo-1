import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
  auth: {
    api: {
      getSession: vi.fn(),
    },
  },
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/db", () => {
  const mockDb: Record<string, unknown> = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    execute: vi.fn(async () => ({ rows: [] })),
    query: {
      inventoryAlerts: { findFirst: vi.fn() },
      storageLocations: { findFirst: vi.fn() },
    },
  };
  mockDb.transaction = vi.fn(async (fn: (tx: typeof mockDb) => Promise<unknown>) => fn(mockDb));
  return { db: mockDb };
});

vi.mock("@/lib/services/supplier-claim-service", () => ({
  SupplierClaimService: {
    getClaim: vi.fn(),
    updateStatus: vi.fn(),
  },
}));

import { auth, getSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { SupplierClaimService } from "@/lib/services/supplier-claim-service";
import { PATCH as patchAlert, POST as postAlert } from "@/app/api/inventory/alerts/[id]/route";
import { PATCH as patchAlertHistory } from "@/app/api/inventory/alerts/history/[id]/route";
import { GET as getClaim, PATCH as patchClaim } from "@/app/api/inventory/claims/[id]/route";
import { POST as postOcr } from "@/app/api/inventory/ocr/route";
import { POST as simulateRecipe } from "@/app/api/inventory/recipes/simulate/route";
import { GET as getVariance } from "@/app/api/inventory/reports/variance/route";
import { PATCH as patchLocation, DELETE as deleteLocation } from "@/app/api/inventory/storage-locations/[id]/route";
import { POST as postTransfer } from "@/app/api/inventory/transfers/route";

const COMPANY_A = "00000000-0000-4000-8000-000000000001";
const COMPANY_B = "00000000-0000-4000-8000-000000000002";
const BRANCH_A1 = "00000000-0000-4000-8000-000000000011";
const BRANCH_A2 = "00000000-0000-4000-8000-000000000012";
const ENTITY_ID = "00000000-0000-4000-8000-000000000099";

function setActor(role: string, companyId = COMPANY_A, branchId: string | null = BRANCH_A1) {
  const session = {
    user: { id: "u-1", role, companyId, branchId, email: "test@pulso.mx" },
    session: { id: "s-1" },
  };
  vi.mocked(getSession).mockResolvedValue(session as never);
  vi.mocked(auth.api.getSession).mockResolvedValue(session as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Audit RBAC & tenant/branch closure on 14 inventory routes", () => {
  it("blocks EMPLEADO from mutating alerts, claims, OCR, transfers, storage locations and reading financial variance/simulate", async () => {
    setActor("EMPLEADO");

    const r1 = await patchAlert(
      new NextRequest(`http://localhost/api/inventory/alerts/${ENTITY_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "RESOLVED" }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(r1.status).toBe(403);

    const r2 = await patchAlertHistory(
      new NextRequest(`http://localhost/api/inventory/alerts/history/${ENTITY_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "RESOLVED" }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(r2.status).toBe(403);

    const r3 = await postAlert(
      new NextRequest(`http://localhost/api/inventory/alerts/${ENTITY_ID}`, {
        method: "POST",
        body: JSON.stringify({ companyId: COMPANY_B, branchId: BRANCH_A1, itemId: ENTITY_ID, type: "LOW_STOCK", severity: "ALTA" }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(r3.status).toBe(403);

    const r4 = await patchClaim(
      new NextRequest(`http://localhost/api/inventory/claims/${ENTITY_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CLOSED" }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(r4.status).toBe(403);

    const r5 = await postOcr(
      new NextRequest("http://localhost/api/inventory/ocr", {
        method: "POST",
        body: JSON.stringify({ image: "data:image/png;base64,AAAA" }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(r5.status).toBe(403);

    const r6 = await simulateRecipe(
      new NextRequest("http://localhost/api/inventory/recipes/simulate", {
        method: "POST",
        body: JSON.stringify({ itemId: ENTITY_ID, percentageChange: 0.1 }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(r6.status).toBe(403);

    const r7 = await getVariance(
      new NextRequest(`http://localhost/api/inventory/reports/variance?branchId=${BRANCH_A1}`),
    );
    expect(r7.status).toBe(403);

    const r8 = await patchLocation(
      new NextRequest(`http://localhost/api/inventory/storage-locations/${ENTITY_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ name: "Hack" }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(r8.status).toBe(403);

    const r9 = await postTransfer(
      new NextRequest("http://localhost/api/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({ toBranchId: BRANCH_A2, items: [{ itemId: ENTITY_ID, requestedQuantity: 1 }] }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(r9.status).toBe(403);
  });

  it("blocks SUPERVISOR from deleting storage locations (requires delete permission)", async () => {
    setActor("SUPERVISOR");
    const res = await deleteLocation(
      new NextRequest(`http://localhost/api/inventory/storage-locations/${ENTITY_ID}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(res.status).toBe(403);
  });

  it("prevents cross-tenant IDOR on claims/[id] and alerts/[id]", async () => {
    setActor("ADMIN", COMPANY_A, null);

    vi.mocked(SupplierClaimService.getClaim).mockResolvedValue({
      id: ENTITY_ID,
      companyId: COMPANY_B,
      branchId: BRANCH_A1,
      status: "OPEN",
    } as never);

    const getRes = await getClaim(
      new NextRequest(`http://localhost/api/inventory/claims/${ENTITY_ID}`),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(getRes.status).toBe(404);

    vi.mocked(db.query.inventoryAlerts.findFirst).mockResolvedValue(undefined as never);
    const patchRes = await patchAlert(
      new NextRequest(`http://localhost/api/inventory/alerts/${ENTITY_ID}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "RESOLVED" }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(patchRes.status).toBe(404);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("prevents GERENTE from accessing another branch's claim", async () => {
    setActor("GERENTE", COMPANY_A, BRANCH_A1);

    vi.mocked(SupplierClaimService.getClaim).mockResolvedValue({
      id: ENTITY_ID,
      companyId: COMPANY_A,
      branchId: BRANCH_A2,
      status: "OPEN",
    } as never);

    const res = await getClaim(
      new NextRequest(`http://localhost/api/inventory/claims/${ENTITY_ID}`),
      { params: Promise.resolve({ id: ENTITY_ID }) },
    );
    expect(res.status).toBe(403);
  });
});
