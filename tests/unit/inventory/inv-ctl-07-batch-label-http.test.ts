import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-gerente",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
      functionalProfile: undefined as string | undefined,
    },
  },
  txRows: [] as Array<Record<string, unknown>>,
  assertBranchOfCompany: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (
      handler: (
        req: NextRequest,
        ctx: { auth: typeof mocks.auth; params?: Promise<{ id: string }> },
      ) => Promise<Response>,
    ) =>
    async (req: NextRequest, ctx?: { params?: Promise<{ id: string }> }) => {
      try {
        return await handler(req, { ...(ctx ?? {}), auth: mocks.auth });
      } catch (err: unknown) {
        const e = err as { statusCode?: number; message?: string };
        return new Response(JSON.stringify({ error: e.message ?? "error" }), {
          status: e.statusCode ?? 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    },
}));

vi.mock("@/lib/db", () => ({ db: {} }));

vi.mock("@/lib/branch-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/branch-scope")>();
  return { ...actual, assertBranchOfCompany: mocks.assertBranchOfCompany };
});

vi.mock("@/lib/db/tenant-context", () => ({
  withCompanyContext: async (
    _scope: unknown,
    fn: (tx: { select: () => unknown }) => Promise<unknown>,
  ) => {
    const chain = {
      from() {
        return chain;
      },
      innerJoin() {
        return chain;
      },
      where() {
        return chain;
      },
      limit: async () => mocks.txRows,
    };
    return fn({ select: () => chain });
  },
}));

import { GET as getBatchLabel } from "@/app/api/inventory/batches/[id]/label/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const BATCH_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    batchId: BATCH_ID,
    branchId: BRANCH_A,
    lotNumber: "LOT-001",
    expirationDate: new Date("2027-06-30T00:00:00.000Z"),
    receivedAt: new Date("2027-05-01T15:30:00.000Z"),
    initialQuantity: "12.5000",
    currentQuantity: "10.0000",
    branchName: "Sucursal Centro",
    itemName: "Pechuga de pollo",
    sku: "POLLO-01",
    unit: "KG",
    ...overrides,
  };
}

function get(id: string = BATCH_ID) {
  return getBatchLabel(
    new NextRequest(`http://localhost/api/inventory/batches/${id}/label`, {
      method: "GET",
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("INV-CTL-07: GET /api/inventory/batches/[id]/label", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = "11111111-1111-4111-8111-111111111111";
    mocks.auth.user = {
      id: "u-gerente",
      role: "GERENTE",
      branchId: BRANCH_A,
      functionalProfile: undefined,
    };
    mocks.txRows = [makeRow()];
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
  });

  it("devuelve la etiqueta lista para imprimir para un lote de la sucursal del usuario", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { label: Record<string, unknown> };
    };
    expect(body.data.label).toMatchObject({
      batchId: BATCH_ID,
      qrPayload: `/dashboard/inventory/lotes?batchId=${BATCH_ID}`,
      itemName: "Pechuga de pollo",
      sku: "POLLO-01",
      lotNumber: "LOT-001",
      expirationDate: "2027-06-30",
      receivedAt: "2027-05-01T15:30:00.000Z",
      branchName: "Sucursal Centro",
      quantity: 12.5,
      unit: "KG",
    });
    expect(mocks.assertBranchOfCompany).toHaveBeenCalledWith(
      mocks.auth.tenantId,
      BRANCH_A,
    );
  });

  it("lote sin caducidad ni lote responde con etiquetas legibles", async () => {
    mocks.txRows = [
      makeRow({
        lotNumber: null,
        expirationDate: null,
        receivedAt: null,
        sku: null,
      }),
    ];
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { label: Record<string, unknown> } };
    expect(body.data.label).toMatchObject({
      lotNumber: null,
      lotNumberLabel: "Sin lote",
      expirationDate: null,
      expirationLabel: "Sin caducidad",
      sku: null,
    });
  });

  it("lote de otra empresa responde 404 sin llamar assertBranchOfCompany", async () => {
    mocks.txRows = [];
    const res = await get();
    expect(res.status).toBe(404);
    expect(mocks.assertBranchOfCompany).not.toHaveBeenCalled();
  });

  it("id que no es UUID responde 404 sin consultar la base", async () => {
    const res = await get("no-es-uuid");
    expect(res.status).toBe(404);
    expect(mocks.assertBranchOfCompany).not.toHaveBeenCalled();
  });

  it("manager no puede imprimir etiquetas de otra sucursal (403)", async () => {
    mocks.txRows = [makeRow({ branchId: BRANCH_B, branchName: "Sucursal Norte" })];
    const res = await get();
    expect(res.status).toBe(403);
  });

  it("rol acotado sin sucursal asignada recibe 403 sin consultar", async () => {
    mocks.auth.user = {
      id: "u-gerente",
      role: "GERENTE",
      branchId: null,
      functionalProfile: undefined,
    };
    const res = await get();
    expect(res.status).toBe(403);
    expect(mocks.assertBranchOfCompany).not.toHaveBeenCalled();
  });

  it("admin de empresa puede imprimir cualquier sucursal de su empresa", async () => {
    mocks.auth.user = {
      id: "u-admin",
      role: "ADMIN",
      branchId: null,
      functionalProfile: undefined,
    };
    mocks.txRows = [makeRow({ branchId: BRANCH_B, branchName: "Sucursal Norte" })];
    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { label: Record<string, unknown> } };
    expect(body.data.label.branchName).toBe("Sucursal Norte");
  });

  it("admin con perfil funcional sin inventario recibe 403", async () => {
    mocks.auth.user = {
      id: "u-admin-finanzas",
      role: "ADMIN",
      branchId: null,
      functionalProfile: "FINANZAS",
    };
    const res = await get();
    expect(res.status).toBe(403);
    expect(mocks.txRows).toHaveLength(1);
    expect(mocks.assertBranchOfCompany).not.toHaveBeenCalled();
  });
});
