import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-gerente",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    } as { id: string; role: string; branchId: string | null },
  },
  getCyclicCountConfig: vi.fn(),
  previewCyclicCount: vi.fn(),
  updateCyclicCountConfig: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (handler: (req: NextRequest, ctx: { auth: typeof mocks.auth }) => Promise<Response>) =>
    async (req: NextRequest) => {
      try {
        return await handler(req, { auth: mocks.auth });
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

vi.mock("@/lib/services/cyclic-count-service", () => ({
  getCyclicCountConfig: mocks.getCyclicCountConfig,
  previewCyclicCount: mocks.previewCyclicCount,
  updateCyclicCountConfig: mocks.updateCyclicCountConfig,
}));

import { ApiError } from "@/lib/api/error";
import {
  GET as getCyclicCounts,
  PUT as putCyclicCounts,
} from "@/app/api/inventory/cyclic-counts/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    id: null,
    companyId: mocks.auth.tenantId,
    enabled: true,
    classACadence: "DAILY",
    classBCadence: "TWICE_WEEKLY",
    classCCadence: "WEEKLY",
    lookbackDays: 30,
    maxDailyCritical: 10,
    updatedBy: null,
    updatedAt: null,
    ...overrides,
  };
}

function makePreview(overrides: Record<string, unknown> = {}) {
  return {
    branchId: BRANCH_A,
    businessDate: "2027-01-04",
    enabled: true,
    config: makeConfig(),
    items: [
      {
        itemId: "item-a",
        name: "Pollo",
        sku: "SKU-A",
        abcClass: "A_CRITICAL",
        cadence: "DAILY",
        due: true,
        reason: "SCHEDULED",
        consumedQuantity: 100,
        unitCostCents: 1_000,
        consumptionCostCents: 100_000,
        cumulativeCostSharePct: 55.6,
      },
    ],
    dueItems: [],
    dueItemIds: ["item-a"],
    existingRunId: null,
    ...overrides,
  };
}

function get(query = "") {
  return getCyclicCounts(
    new NextRequest(`http://localhost/api/inventory/cyclic-counts${query}`, {
      method: "GET",
    }),
  );
}

function put(body: unknown) {
  return putCyclicCounts(
    new NextRequest("http://localhost/api/inventory/cyclic-counts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("INV-CTL-06: GET/PUT /api/inventory/cyclic-counts", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.tenantId = "11111111-1111-4111-8111-111111111111";
    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    mocks.getCyclicCountConfig.mockResolvedValue(makeConfig());
    mocks.previewCyclicCount.mockImplementation(async (args: { branchId: string }) => {
      if (args.branchId === BRANCH_B) throw ApiError.notFound("Sucursal no encontrada.");
      return makePreview();
    });
    mocks.updateCyclicCountConfig.mockImplementation(
      async (args: { lookbackDays?: number; classBCadence?: string; reason?: string }) =>
        makeConfig({
          ...(args.lookbackDays !== undefined ? { lookbackDays: args.lookbackDays } : {}),
          ...(args.classBCadence !== undefined ? { classBCadence: args.classBCadence } : {}),
          updatedBy: mocks.auth.user.id,
        }),
    );
  });

  describe("GET configuración y preview", () => {
    it("sin branchId devuelve sólo la configuración por empresa", async () => {
      const res = await get();
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { config: unknown; preview: unknown } };
      expect(body.data.config).toMatchObject({
        companyId: mocks.auth.tenantId,
        classACadence: "DAILY",
        classBCadence: "TWICE_WEEKLY",
        classCCadence: "WEEKLY",
        lookbackDays: 30,
        maxDailyCritical: 10,
      });
      expect(body.data.preview).toBeNull();
      expect(mocks.getCyclicCountConfig).toHaveBeenCalledWith(mocks.auth.tenantId);
      expect(mocks.previewCyclicCount).not.toHaveBeenCalled();
    });

    it("con branchId de su sucursal devuelve preview y pasa fecha de negocio", async () => {
      const res = await get(`?branchId=${BRANCH_A}&businessDate=2027-01-04`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        data: { preview: { dueItemIds: string[]; businessDate: string } };
      };
      expect(body.data.preview).toMatchObject({
        branchId: BRANCH_A,
        businessDate: "2027-01-04",
        dueItemIds: ["item-a"],
      });
      expect(mocks.previewCyclicCount).toHaveBeenCalledWith({
        companyId: mocks.auth.tenantId,
        branchId: BRANCH_A,
        businessDate: "2027-01-04",
      });
    });

    it("sin businessDate deja que el servicio resuelva la fecha local", async () => {
      const res = await get(`?branchId=${BRANCH_A}`);
      expect(res.status).toBe(200);
      expect(mocks.previewCyclicCount).toHaveBeenCalledWith({
        companyId: mocks.auth.tenantId,
        branchId: BRANCH_A,
        businessDate: undefined,
      });
    });

    it("manager no puede previsualizar otra sucursal (403)", async () => {
      const res = await get(`?branchId=${BRANCH_B}`);
      expect(res.status).toBe(403);
      expect(mocks.previewCyclicCount).not.toHaveBeenCalled();
    });

    it("branchId no UUID devuelve 400 antes de consultar servicio", async () => {
      const res = await get("?branchId=no-es-uuid");
      expect(res.status).toBe(400);
      expect(mocks.previewCyclicCount).not.toHaveBeenCalled();
    });

    it("admin con sucursal de otra empresa recibe 404", async () => {
      mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
      const res = await get(`?branchId=${BRANCH_B}`);
      expect(res.status).toBe(404);
      expect(mocks.previewCyclicCount).toHaveBeenCalledWith({
        companyId: mocks.auth.tenantId,
        branchId: BRANCH_B,
        businessDate: undefined,
      });
    });
  });

  describe("PUT configuración", () => {
    it("rol sin permiso de actualización recibe 403", async () => {
      mocks.auth.user = { id: "u-ro", role: "READONLY", branchId: BRANCH_A };
      const res = await put({ lookbackDays: 45 });
      expect(res.status).toBe(403);
      expect(mocks.updateCyclicCountConfig).not.toHaveBeenCalled();
    });

    it("rol acotado sin sucursal asignada recibe 403", async () => {
      mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: null };
      const res = await put({ lookbackDays: 45 });
      expect(res.status).toBe(403);
      expect(mocks.updateCyclicCountConfig).not.toHaveBeenCalled();
    });

    it("rechaza cuerpo sin campos de configuración, cadencia inválida y enteros no positivos", async () => {
      expect((await put({ reason: "sólo motivo" })).status).toBe(400);
      expect((await put({})).status).toBe(400);
      expect((await put({ classACadence: "YEARLY" })).status).toBe(400);
      expect((await put({ lookbackDays: 0 })).status).toBe(400);
      expect((await put({ maxDailyCritical: -1 })).status).toBe(400);
      expect((await put({ lookbackDays: 1.5 })).status).toBe(400);
      expect(mocks.updateCyclicCountConfig).not.toHaveBeenCalled();
    });

    it("actualiza campos parciales con actor de sesión y devuelve config", async () => {
      const res = await put({
        classBCadence: "DAILY",
        lookbackDays: 45,
        reason: "Ajuste operativo de cadencia",
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { data: { config: { lookbackDays: number } } };
      expect(body.data.config.lookbackDays).toBe(45);
      expect(mocks.updateCyclicCountConfig).toHaveBeenCalledWith({
        companyId: mocks.auth.tenantId,
        actorId: "u-gerente",
        classBCadence: "DAILY",
        lookbackDays: 45,
        reason: "Ajuste operativo de cadencia",
      });
    });

    it("admin de empresa puede actualizar sin branchId asignado", async () => {
      mocks.auth.user = { id: "u-admin", role: "ADMIN", branchId: null };
      const res = await put({ enabled: false });
      expect(res.status).toBe(200);
      expect(mocks.updateCyclicCountConfig).toHaveBeenCalledWith(
        expect.objectContaining({
          companyId: mocks.auth.tenantId,
          actorId: "u-admin",
          enabled: false,
        }),
      );
    });
  });
});
