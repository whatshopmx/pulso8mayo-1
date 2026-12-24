import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireTenantAuthMock = vi.fn();

vi.mock("@/lib/api/with-auth", () => ({
  requireTenantAuth: (...args: unknown[]) => requireTenantAuthMock(...args),
}));

vi.mock("@/lib/branch-scope", () => ({
  enforceBranchScope: vi.fn((_role, _sb, reqBranch) => reqBranch ?? "44444444-4444-4444-8444-444444444444"),
  resolveBranchScope: vi.fn((_role, _sb, reqBranch) => (reqBranch ? { kind: "BRANCH", branchId: reqBranch } : { kind: "ALL" })),
  assertBranchOfCompany: vi.fn(async () => undefined),
}));

vi.mock("@/lib/services/receiving-service", () => ({
  processReceiving: vi.fn(async () => ({ id: "rec-1" })),
}));

vi.mock("@/lib/services/invoice-matching-service", () => ({
  InvoiceMatchingService: {
    getInvoiceDetail: vi.fn(async () => ({ invoice: { id: "inv-1" } })),
    associateToReceiving: vi.fn(async () => ({ invoice: { id: "inv-1" } })),
    approveMatchException: vi.fn(async () => ({ id: "inv-1", matchStatus: "APPROVED" })),
  },
}));

vi.mock("@/lib/db", () => {
  const db = {
    execute: vi.fn(async () => []),
    transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
    select: vi.fn(() => ({
      from: () => ({
        leftJoin: () => ({
          leftJoin: () => ({
            where: () => ({
              orderBy: () => ({
                limit: async () => [],
              }),
            }),
          }),
        }),
      }),
    })),
  };
  return { db };
});

import { GET as listReceiving, POST as createReceiving } from "@/app/api/inventory/receiving/route";
import { GET as listInvoices } from "@/app/api/inventory/invoices/route";
import { POST as uploadInvoice } from "@/app/api/inventory/invoices/upload/route";
import { PATCH as associateInvoice } from "@/app/api/inventory/invoices/[id]/route";
import { POST as approveException } from "@/app/api/inventory/invoices/[id]/approve-exception/route";

const COMPANY_ID = "11111111-1111-4111-8111-111111111111";
const INVOICE_ID = "22222222-2222-4222-8222-222222222222";
const RECEIVING_ID = "33333333-3333-4333-8333-333333333333";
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

describe("CF-05.g3 — Recepción y facturas CxP: separación COMPRAS vs FINANZAS vs RH", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("receiving (GET/POST) y asociación 3-way (PATCH invoices/[id]) permiten COMPRAS y bloquean FINANZAS/RH (403)", async () => {
    mockProfile("COMPRAS");
    const params = Promise.resolve({ id: INVOICE_ID });

    expect((await listReceiving(new NextRequest(`http://localhost/api/inventory/receiving?branchId=${BRANCH_ID}`))).status).toBe(200);
    expect(
      (
        await createReceiving(
          new NextRequest("http://localhost/api/inventory/receiving", {
            method: "POST",
            body: JSON.stringify({ branchId: BRANCH_ID, items: [] }),
          }),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await associateInvoice(
          new NextRequest(`http://localhost/api/inventory/invoices/${INVOICE_ID}`, {
            method: "PATCH",
            body: JSON.stringify({ receivingReportId: RECEIVING_ID }),
          }),
          { params },
        )
      ).status,
    ).toBe(200);

    for (const denied of ["FINANZAS", "RH", "INVALID", null] as const) {
      mockProfile(denied);
      expect((await listReceiving(new NextRequest(`http://localhost/api/inventory/receiving?branchId=${BRANCH_ID}`))).status).toBe(403);
      expect(
        (
          await createReceiving(
            new NextRequest("http://localhost/api/inventory/receiving", {
              method: "POST",
              body: JSON.stringify({ branchId: BRANCH_ID, items: [] }),
            }),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await associateInvoice(
            new NextRequest(`http://localhost/api/inventory/invoices/${INVOICE_ID}`, {
              method: "PATCH",
              body: JSON.stringify({ receivingReportId: RECEIVING_ID }),
            }),
            { params },
          )
        ).status,
      ).toBe(403);
    }
  });

  it("invoices/upload permite solo COMPRAS (403 a FINANZAS/RH); GET invoices permite COMPRAS y FINANZAS (403 a RH)", async () => {
    // GET invoices: COMPRAS y FINANZAS permitidos; RH denegado 403
    for (const allowed of ["COMPRAS", "FINANZAS"] as const) {
      mockProfile(allowed);
      expect((await listInvoices(new NextRequest(`http://localhost/api/inventory/invoices?id=${INVOICE_ID}`))).status).toBe(200);
    }
    for (const denied of ["RH", "INVALID", null] as const) {
      mockProfile(denied);
      expect((await listInvoices(new NextRequest(`http://localhost/api/inventory/invoices?id=${INVOICE_ID}`))).status).toBe(403);
    }

    // POST invoices/upload: FINANZAS y RH denegados 403 antes de leer formData
    for (const denied of ["FINANZAS", "RH", "INVALID", null] as const) {
      mockProfile(denied);
      const res = await uploadInvoice(
        new NextRequest("http://localhost/api/inventory/invoices/upload", { method: "POST" }),
      );
      expect(res.status).toBe(403);
    }
  });

  it("approve-exception (SoD 3-Way Match) permite FINANZAS y bloquea COMPRAS y RH (403)", async () => {
    const params = Promise.resolve({ id: INVOICE_ID });

    mockProfile("FINANZAS");
    const finRes = await approveException(
      new NextRequest(`http://localhost/api/inventory/invoices/${INVOICE_ID}/approve-exception`, {
        method: "POST",
        body: JSON.stringify({ reason: "Diferencia validada con nota de crédito" }),
      }),
      { params },
    );
    expect(finRes.status).toBe(200);

    for (const denied of ["COMPRAS", "RH", "INVALID", null] as const) {
      mockProfile(denied);
      const res = await approveException(
        new NextRequest(`http://localhost/api/inventory/invoices/${INVOICE_ID}/approve-exception`, {
          method: "POST",
          body: JSON.stringify({ reason: "Intento autoaprobación" }),
        }),
        { params },
      );
      expect(res.status).toBe(403);
    }
  });
});
