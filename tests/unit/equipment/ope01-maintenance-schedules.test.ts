/**
 * OPE-01.a / OPE-01.b — Pruebas unitarias V1 (reglas puras) + V3 HTTP
 * (`/api/equipment/maintenance/schedules`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  buildMaintenanceOccurrenceKey,
  computeNextOccurrenceDate,
  isScheduleDue,
  resolveNextScheduledOccurrence,
  validateMaintenanceScheduleInput,
} from "@/lib/services/maintenance-schedule-rules";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-gerente",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    },
  },
  createMaintenanceSchedule: vi.fn(),
  updateMaintenanceSchedule: vi.fn(),
  listMaintenanceSchedules: vi.fn(),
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

vi.mock("@/lib/services/maintenance-schedule-service", () => ({
  createMaintenanceSchedule: mocks.createMaintenanceSchedule,
  updateMaintenanceSchedule: mocks.updateMaintenanceSchedule,
  listMaintenanceSchedules: mocks.listMaintenanceSchedules,
}));

import { GET, PATCH, POST } from "@/app/api/equipment/maintenance/schedules/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const EQUIP_1 = "44444444-4444-4444-8444-444444444444";
const SCHED_1 = "55555555-5555-4555-8555-555555555555";

describe("OPE-01.a / OPE-01.b — Reglas puras de recurrencia y generación", () => {
  it("rechaza fechas inválidas, vigencia invertida, CUSTOM sin customDays y horas inválidas", () => {
    expect(
      validateMaintenanceScheduleInput({
        maintenanceType: "PREVENTIVE",
        frequency: "CUSTOM",
        customDays: null,
        tasks: ["Limpiar filtros"],
        nextScheduledDate: new Date("2026-12-01T08:00:00Z"),
      }),
    ).toMatchObject({ ok: false });

    expect(
      validateMaintenanceScheduleInput({
        maintenanceType: "PREVENTIVE",
        frequency: "MONTHLY",
        tasks: ["Limpiar filtros"],
        nextScheduledDate: new Date("2026-12-01T08:00:00Z"),
        effectiveFrom: new Date("2026-12-10T00:00:00Z"),
        effectiveUntil: new Date("2026-12-05T00:00:00Z"),
      }),
    ).toMatchObject({ ok: false });

    expect(
      validateMaintenanceScheduleInput({
        maintenanceType: "PREVENTIVE",
        frequency: "WEEKLY",
        tasks: ["Revisar termostato"],
        preferredTimeOfDay: "25:99",
        nextScheduledDate: new Date("2026-12-01T08:00:00Z"),
      }),
    ).toMatchObject({ ok: false });

    expect(
      validateMaintenanceScheduleInput({
        maintenanceType: "PREVENTIVE",
        frequency: "WEEKLY",
        tasks: ["Revisar termostato"],
        zone: "Cocina caliente",
        preferredDayOfWeek: 1,
        preferredTimeOfDay: "08:30",
        nextScheduledDate: new Date("2026-12-01T08:30:00Z"),
        effectiveFrom: new Date("2026-12-01T00:00:00Z"),
        effectiveUntil: new Date("2027-06-01T00:00:00Z"),
      }),
    ).toEqual({ ok: true });
  });

  it("construye clave determinista de ocurrencia y calcula siguiente fecha respetando vigencia", () => {
    const base = new Date("2026-11-28T08:00:00Z");
    expect(buildMaintenanceOccurrenceKey(SCHED_1, base)).toBe(`${SCHED_1}:2026-11-28`);
    expect(computeNextOccurrenceDate(base, "WEEKLY").toISOString()).toBe("2026-12-05T08:00:00.000Z");
    expect(computeNextOccurrenceDate(base, "CUSTOM", 10).toISOString()).toBe("2026-12-08T08:00:00.000Z");

    expect(
      isScheduleDue(
        {
          isActive: true,
          nextScheduledDate: new Date("2026-11-28T08:00:00Z"),
          effectiveFrom: new Date("2026-11-01T00:00:00Z"),
          effectiveUntil: new Date("2026-12-31T23:59:59Z"),
        },
        new Date("2026-11-28T09:00:00Z"),
      ),
    ).toBe(true);

    // Anclado a fecha de cierre vs programada y desactivación al vencer effectiveUntil
    const byCompleted = resolveNextScheduledOccurrence({
      scheduledDate: new Date("2026-11-20T08:00:00Z"),
      completedDate: new Date("2026-11-23T08:00:00Z"),
      frequency: "WEEKLY",
      anchorMode: "COMPLETED_DATE",
    });
    expect(byCompleted.nextDate?.toISOString()).toBe("2026-11-30T08:00:00.000Z");
    expect(byCompleted.deactivate).toBe(false);

    const expired = resolveNextScheduledOccurrence({
      scheduledDate: new Date("2026-11-28T08:00:00Z"),
      frequency: "MONTHLY",
      effectiveUntil: new Date("2026-12-15T00:00:00Z"),
    });
    expect(expired).toEqual({ nextDate: null, deactivate: true });
  });
});

describe("OPE-01.a — Contrato HTTP V3 (/api/equipment/maintenance/schedules)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    mocks.createMaintenanceSchedule.mockResolvedValue({ id: SCHED_1 });
    mocks.updateMaintenanceSchedule.mockResolvedValue({ id: SCHED_1, isActive: false });
    mocks.listMaintenanceSchedules.mockResolvedValue([{ id: SCHED_1 }]);
  });

  it("permite crear/listar/actualizar en la propia sucursal y rechaza otra sucursal (403) y EMPLEADO (403)", async () => {
    const postOk = await POST(
      new NextRequest("http://localhost/api/equipment/maintenance/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          equipmentId: EQUIP_1,
          maintenanceType: "PREVENTIVE",
          frequency: "WEEKLY",
          tasks: ["Limpiar serpentín"],
          zone: "Cocina fría",
          assigneeId: "u-tec",
          nextScheduledDate: "2026-12-01T08:00:00Z",
          effectiveFrom: "2026-12-01T00:00:00Z",
          effectiveUntil: "2027-01-01T00:00:00Z",
        }),
      }),
    );
    expect(postOk.status).toBe(200);
    expect(mocks.createMaintenanceSchedule).toHaveBeenCalledTimes(1);

    // GERENTE en otra sucursal -> 403
    const postOtherBranch = await POST(
      new NextRequest("http://localhost/api/equipment/maintenance/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_B,
          equipmentId: EQUIP_1,
          maintenanceType: "PREVENTIVE",
          frequency: "WEEKLY",
          tasks: ["Limpiar serpentín"],
          nextScheduledDate: "2026-12-01T08:00:00Z",
        }),
      }),
    );
    expect(postOtherBranch.status).toBe(403);

    // Fecha inválida -> 400
    const postBadDate = await POST(
      new NextRequest("http://localhost/api/equipment/maintenance/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          equipmentId: EQUIP_1,
          maintenanceType: "PREVENTIVE",
          frequency: "WEEKLY",
          tasks: ["Limpiar serpentín"],
          nextScheduledDate: "fecha-invalida",
        }),
      }),
    );
    expect(postBadDate.status).toBe(400);

    // EMPLEADO sin permiso -> 403
    mocks.auth.user = { id: "u-emp", role: "EMPLEADO", branchId: BRANCH_A };
    const postEmp = await POST(
      new NextRequest("http://localhost/api/equipment/maintenance/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          equipmentId: EQUIP_1,
          maintenanceType: "PREVENTIVE",
          frequency: "WEEKLY",
          tasks: ["Limpiar serpentín"],
          nextScheduledDate: "2026-12-01T08:00:00Z",
        }),
      }),
    );
    expect(postEmp.status).toBe(403);

    // GET y PATCH con GERENTE
    mocks.auth.user = { id: "u-gerente", role: "GERENTE", branchId: BRANCH_A };
    const getRes = await GET(new NextRequest(`http://localhost/api/equipment/maintenance/schedules?branchId=${BRANCH_A}`));
    expect(getRes.status).toBe(200);
    const patchRes = await PATCH(
      new NextRequest("http://localhost/api/equipment/maintenance/schedules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId: SCHED_1, branchId: BRANCH_A, isActive: false }),
      }),
    );
    expect(patchRes.status).toBe(200);
  });
});
