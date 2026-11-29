import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockGetSession, mockGetTenantContext, mockRequirePermissionApi } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockGetTenantContext: vi.fn(),
  mockRequirePermissionApi: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
}));

vi.mock("@/lib/auth", () => ({
  getSession: mockGetSession,
  auth: { api: { getSession: mockGetSession } },
}));

vi.mock("@/lib/tenant-context", () => ({
  getTenantContext: mockGetTenantContext,
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: mockRequirePermissionApi,
}));

vi.mock("@/lib/services/branch-par-config-service", () => ({
  listBranchParConfigs: vi.fn(),
  upsertBranchParConfig: vi.fn(),
}));

vi.mock("@/lib/services/inventory-period-snapshot-service", () => ({
  listInventoryPeriodSnapshots: vi.fn(),
  createInventoryPeriodSnapshot: vi.fn(),
}));

vi.mock("@/lib/services/pnl-cost-center-service", () => ({
  getPnLByCostCenter: vi.fn(),
}));

vi.mock("@/lib/services/channel-import-service", () => ({
  listChannelImportBatches: vi.fn(),
  importChannelBatch: vi.fn(),
}));

vi.mock("@/lib/services/maintenance-schedule-service", () => ({
  listMaintenanceSchedules: vi.fn(),
  createMaintenanceSchedule: vi.fn(),
}));

vi.mock("@/lib/services/oil-measurement-service", () => ({
  listOilMeasurements: vi.fn(),
  recordOilMeasurement: vi.fn(),
}));

vi.mock("@/lib/services/shift-handoff-service", () => ({
  listShiftHandoffs: vi.fn(),
  createShiftHandoff: vi.fn(),
}));

vi.mock("@/lib/services/delivery-availability-service", () => ({
  listDeliveryAvailability: vi.fn(),
  recordDeliveryAvailability: vi.fn(),
}));

vi.mock("@/lib/services/payment-request-service", () => ({
  listPaymentRequests: vi.fn(),
  createPaymentRequest: vi.fn(),
}));

import { GET as getParConfigs } from "@/app/api/inventory/par-configs/route";
import { GET as getSnapshots } from "@/app/api/inventory/period-snapshots/route";
import { GET as getCostCenterPnl } from "@/app/api/finance/pnl/cost-centers/route";
import { GET as getPaymentRequests } from "@/app/api/finance/payment-requests/route";
import { GET as getChannelImports } from "@/app/api/finance/channel-imports/route";
import { GET as getMaintSchedules } from "@/app/api/equipment/maintenance/schedules/route";
import { GET as getOilMeasurements } from "@/app/api/operations/oil-measurements/route";
import { GET as getShiftHandoffs } from "@/app/api/operations/shift-handoffs/route";
import { GET as getDeliveryAvailability } from "@/app/api/operations/delivery-availability/route";

import { listBranchParConfigs } from "@/lib/services/branch-par-config-service";
import { getPnLByCostCenter } from "@/lib/services/pnl-cost-center-service";
import { listChannelImportBatches } from "@/lib/services/channel-import-service";
import { listMaintenanceSchedules } from "@/lib/services/maintenance-schedule-service";
import { listShiftHandoffs } from "@/lib/services/shift-handoff-service";

describe("Checkpoint 8.1 V3 — Fronteras HTTP de empresa y sucursal (SEC-05.inventario y SEC-05.resto)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rechaza con 401/403 cualquier ruta sin sesión o sin contexto de empresa", async () => {
    mockGetSession.mockResolvedValue(null);
    mockGetTenantContext.mockResolvedValue(null);
    mockRequirePermissionApi.mockRejectedValue(new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }));

    const checks = await Promise.all([
      getParConfigs(new NextRequest("http://localhost:3000/api/inventory/par-configs?branchId=b1")),
      getSnapshots(new NextRequest("http://localhost:3000/api/inventory/period-snapshots")),
      getCostCenterPnl(new NextRequest("http://localhost:3000/api/finance/pnl/cost-centers?from=2026-11-01&to=2026-11-30")),
      getPaymentRequests(new NextRequest("http://localhost:3000/api/finance/payment-requests")),
      getChannelImports(new NextRequest("http://localhost:3000/api/finance/channel-imports")),
      getMaintSchedules(new NextRequest("http://localhost:3000/api/equipment/maintenance/schedules")),
      getOilMeasurements(new NextRequest("http://localhost:3000/api/operations/oil-measurements")),
      getShiftHandoffs(new NextRequest("http://localhost:3000/api/operations/shift-handoffs")),
      getDeliveryAvailability(new NextRequest("http://localhost:3000/api/operations/delivery-availability")),
    ]);

    for (const res of checks) {
      expect([401, 403]).toContain(res.status);
    }
  });

  it("propaga exclusivamente companyId de sesión (ignora companyId en query) en inventario, finanzas, canales y operación", async () => {
    const companyA = "11111111-1111-4111-8111-111111111111";
    const foreignCompany = "99999999-9999-4999-8999-999999999999";
    const branchA = "22222222-2222-4222-8222-222222222222";

    mockGetSession.mockResolvedValue({ user: { id: "u1", companyId: companyA, role: "ADMIN" } });
    mockGetTenantContext.mockResolvedValue({ companyId: companyA, userId: "u1", role: "ADMIN" });
    mockRequirePermissionApi.mockResolvedValue({ ctx: { userCompanyId: companyA, userId: "u1", role: "ADMIN" } });

    vi.mocked(listBranchParConfigs).mockResolvedValueOnce([]);
    vi.mocked(getPnLByCostCenter).mockResolvedValueOnce({
      companyId: companyA,
      periodStart: "2026-11-01",
      periodEnd: "2026-11-30",
      rows: [],
      unallocatedCents: 0,
      totalExpenseCents: 0,
    } as never);
    vi.mocked(listChannelImportBatches).mockResolvedValueOnce([]);
    vi.mocked(listMaintenanceSchedules).mockResolvedValueOnce([]);
    vi.mocked(listShiftHandoffs).mockResolvedValueOnce([]);

    const rPar = await getParConfigs(
      new NextRequest(`http://localhost:3000/api/inventory/par-configs?companyId=${foreignCompany}&branchId=${branchA}`)
    );
    const rPnl = await getCostCenterPnl(
      new NextRequest(`http://localhost:3000/api/finance/pnl/cost-centers?companyId=${foreignCompany}&from=2026-11-01&to=2026-11-30`)
    );
    const rChan = await getChannelImports(
      new NextRequest(`http://localhost:3000/api/finance/channel-imports?companyId=${foreignCompany}`)
    );
    const rMaint = await getMaintSchedules(
      new NextRequest(`http://localhost:3000/api/equipment/maintenance/schedules?companyId=${foreignCompany}`)
    );
    const rHandoff = await getShiftHandoffs(
      new NextRequest(`http://localhost:3000/api/operations/shift-handoffs?companyId=${foreignCompany}`)
    );

    expect(rPar.status).toBe(200);
    expect(rPnl.status).toBe(200);
    expect(rChan.status).toBe(200);
    expect(rMaint.status).toBe(200);
    expect(rHandoff.status).toBe(200);

    expect(listBranchParConfigs).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyA, branchId: branchA }));
    expect(getPnLByCostCenter).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyA }));
    expect(listChannelImportBatches).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyA }));
    expect(listMaintenanceSchedules).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyA }));
    expect(listShiftHandoffs).toHaveBeenCalledWith(expect.objectContaining({ companyId: companyA }));
  });
});
