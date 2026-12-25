/**
 * OPE-02 — Pruebas V1 (análisis explicable) + V3 HTTP (`/api/equipment/[id]/maintenance/analytics`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { analyzeEquipmentMaintenanceHistory } from "@/lib/services/equipment-maintenance-analytics";

const mocks = vi.hoisted(() => ({
  user: { id: "u-ger", role: "GERENTE", branchId: "branch-a" },
  tenant: { id: "co-a", branchId: "branch-a" },
  getEquipmentInScope: vi.fn(),
  getMaintenanceHistory: vi.fn(),
}));

vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: mocks.user }),
  requireTenant: async () => mocks.tenant,
}));

vi.mock("@/lib/services/equipment-service", () => ({
  equipmentService: {
    getEquipmentInScope: mocks.getEquipmentInScope,
    getMaintenanceHistory: mocks.getMaintenanceHistory,
  },
}));

import { GET } from "@/app/api/equipment/[id]/maintenance/analytics/route";

describe("OPE-02 — Análisis de historial de mantenimiento (V1)", () => {
  const now = new Date("2026-11-28T12:00:00Z");
  it.each([[249999,"MAINTAIN"],[250000,"REPAIR"],[499999,"REPAIR"],[500000,"REPLACE"]])("uses exact cent thresholds for cost %s",(cost,recommendation)=>{
    const result=analyzeEquipmentMaintenanceHistory({equipmentId:"eq",purchasePriceCents:1000000,now,records:[{id:"p",maintenanceType:"PREVENTIVE",status:"COMPLETED",scheduledDate:"2026-11-01T12:00:00Z",totalCost:Number(cost)}]});
    expect(result.recommendation).toBe(recommendation);
  });

  it("excludes legacy durations and estimates, preserves measured zero and exposes partial coverage", () => {
    const row = { id: "old", maintenanceType: "PREVENTIVE", status: "COMPLETED", scheduledDate: "2026-11-01T12:00:00Z", durationMinutes: 600, estimatedDurationMinutes: 900, actualDurationMinutes: 30 };
    const unknown = analyzeEquipmentMaintenanceHistory({ equipmentId: "eq", records: [row], now });
    expect(unknown.totalDowntimeMinutes).toBeNull(); expect(unknown.downtimeCoverage).toBe(0);
    const measured = analyzeEquipmentMaintenanceHistory({ equipmentId: "eq", records: [row, { ...row, id: "zero", downtimeMinutes: 0 }], now });
    expect(measured.totalDowntimeMinutes).toBe(0); expect(measured.downtimeCoverage).toBe(0.5);
    expect(measured.unmeasuredDowntimeOrders).toBe(1);
  });
  it("does not recommend repair for an old resolved failure or count future completions", () => {
    const records = [
      { id: "old", maintenanceType: "CORRECTIVE", status: "COMPLETED", scheduledDate: "2025-01-01T12:00:00Z", downtimeMinutes: 900 },
      { id: "future", maintenanceType: "EMERGENCY", status: "COMPLETED", scheduledDate: "2027-01-01T12:00:00Z", downtimeMinutes: 900, totalCost: 9999999 },
    ];
    const result = analyzeEquipmentMaintenanceHistory({ equipmentId: "eq", records, now });
    expect(result.recommendation).toBe("MAINTAIN"); expect(result.recentRecurrenceCount).toBe(0);
    expect(result.completedOrders).toBe(1); expect(result.totalCostCents).toBe(0);
  });
  it("uses only recent measured downtime for the recurrence threshold", () => {
    const records = ["2026-10-01", "2026-10-02", "2026-10-03"].map((date, i) => ({ id: String(i), maintenanceType: "CORRECTIVE", status: "COMPLETED", scheduledDate: `${date}T12:00:00Z`, downtimeMinutes: 0 }));
    records.push({ ...records[0], id: "old", scheduledDate: "2025-01-01T12:00:00Z", downtimeMinutes: 1000 });
    expect(analyzeEquipmentMaintenanceHistory({ equipmentId: "eq", records, now }).recommendation).toBe("REPAIR");
    records[0].downtimeMinutes = 240;
    expect(analyzeEquipmentMaintenanceHistory({ equipmentId: "eq", records, now }).recommendation).toBe("REPLACE");
  });

  it("sin historial completado devuelve INSUFFICIENT_HISTORY y nunca inventa recomendación", () => {
    const res = analyzeEquipmentMaintenanceHistory({
      equipmentId: "eq-new",
      purchasePriceCents: 5_000_000,
      records: [
        {
          id: "m1",
          maintenanceType: "PREVENTIVE",
          status: "SCHEDULED",
          scheduledDate: "2026-12-01T08:00:00Z",
        },
      ],
      now,
    });
    expect(res.recommendation).toBe("INSUFFICIENT_HISTORY");
    expect(res.completedOrders).toBe(0);
    expect(res.totalDowntimeMinutes).toBeNull();
    expect(res.reasons[0]).toMatch(/historial/i);
  });

  it("recomienda MAINTAIN con solo preventivos, REPAIR con correctivo aislado y REPLACE por costo >= 50% o reincidencia crítica", () => {
    const maintain = analyzeEquipmentMaintenanceHistory({
      equipmentId: "eq-1",
      purchasePriceCents: 4_000_000,
      records: [
        {
          id: "p1",
          maintenanceType: "PREVENTIVE",
          status: "COMPLETED",
          scheduledDate: "2026-10-01T08:00:00Z",
          completedDate: "2026-10-01T09:00:00Z",
          downtimeMinutes: 60,
          totalCost: 80_000,
        },
      ],
      now,
    });
    expect(maintain.recommendation).toBe("MAINTAIN");
    expect(maintain.totalDowntimeMinutes).toBe(60);
    expect(maintain.totalCostCents).toBe(80_000);

    const repair = analyzeEquipmentMaintenanceHistory({
      equipmentId: "eq-2",
      purchasePriceCents: 4_000_000,
      records: [
        {
          id: "c1",
          maintenanceType: "CORRECTIVE",
          status: "COMPLETED",
          scheduledDate: "2026-11-10T08:00:00Z",
          completedDate: "2026-11-10T10:00:00Z",
          downtimeMinutes: 120,
          partsCost: 200_000,
          laborCost: 100_000,
        },
      ],
      now,
    });
    expect(repair.recommendation).toBe("REPAIR");
    expect(repair.totalCostCents).toBe(300_000);
    expect(repair.recentRecurrenceCount).toBe(1);

    const replaceByRecurrence = analyzeEquipmentMaintenanceHistory({
      equipmentId: "eq-3",
      purchasePriceCents: 10_000_000,
      records: [
        { id: "e1", maintenanceType: "EMERGENCY", status: "COMPLETED", scheduledDate: "2026-10-05T08:00:00Z", completedDate: "2026-10-05T10:00:00Z", downtimeMinutes: 100, totalCost: 150_000 },
        { id: "e2", maintenanceType: "CORRECTIVE", status: "COMPLETED", scheduledDate: "2026-10-25T08:00:00Z", completedDate: "2026-10-25T10:00:00Z", downtimeMinutes: 90, totalCost: 150_000 },
        { id: "e3", maintenanceType: "EMERGENCY", status: "COMPLETED", scheduledDate: "2026-11-15T08:00:00Z", completedDate: "2026-11-15T10:00:00Z", downtimeMinutes: 80, totalCost: 150_000 },
      ],
      now,
    });
    expect(replaceByRecurrence.recommendation).toBe("REPLACE");
    expect(replaceByRecurrence.totalDowntimeMinutes).toBe(270);
    expect(replaceByRecurrence.recentRecurrenceCount).toBe(3);
    expect(replaceByRecurrence.reasons.some((r) => r.includes("270 min"))).toBe(true);
  });
});

describe("OPE-02 — Endpoint HTTP V3 /api/equipment/[id]/maintenance/analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getEquipmentInScope.mockResolvedValue({
      id: "eq-1",
      purchasePrice: 1_000_000,
    });
    mocks.getMaintenanceHistory.mockResolvedValue([
      {
        id: "m1",
        maintenanceType: "CORRECTIVE",
        status: "COMPLETED",
        scheduledDate: new Date("2026-11-15T08:00:00Z"),
        completedDate: new Date("2026-11-15T10:00:00Z"),
        downtimeMinutes: 120,
        totalCost: 600_000, // 60% del valor de compra -> REPLACE
      },
    ]);
  });

  it("expone downtime, costo, relación compra y recomendación REPLACE explicable", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/equipment/eq-1/maintenance/analytics"),
      { params: Promise.resolve({ id: "eq-1" }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.analytics).toMatchObject({
      equipmentId: "eq-1",
      totalDowntimeMinutes: 120,
      totalCostCents: 600_000,
      costToPurchaseRatio: 0.6,
      recommendation: "REPLACE",
    });
    expect(body.data.analytics.reasons.length).toBeGreaterThan(0);
  });
});
