import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const COMPANY_A = "11111111-1111-4111-8111-111111111111";
const BRANCH_A1 = "22222222-2222-4222-8222-222222222221";
const EQUIP_ID = "33333333-3333-4333-8333-333333333331";
const MAINT_ID = "44444444-4444-4444-8444-444444444441";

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
  createEquipment: vi.fn(),
  getEquipmentInScope: vi.fn(),
  updateEquipment: vi.fn(),
  deleteEquipment: vi.fn(),
  scheduleMaintenance: vi.fn(),
  getMaintenanceInScope: vi.fn(),
  completeMaintenance: vi.fn(),
  createWarranty: vi.fn(),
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

vi.mock("@/lib/services/equipment-service", () => ({
  equipmentService: {
    createEquipment: mocks.createEquipment,
    getEquipmentInScope: mocks.getEquipmentInScope,
    updateEquipment: mocks.updateEquipment,
    deleteEquipment: mocks.deleteEquipment,
    scheduleMaintenance: mocks.scheduleMaintenance,
    getMaintenanceInScope: mocks.getMaintenanceInScope,
    completeMaintenance: mocks.completeMaintenance,
    createWarranty: mocks.createWarranty,
  },
}));

import { POST as postEquipment } from "@/app/api/equipment/route";
import { PUT as putEquipment, DELETE as deleteEquipment } from "@/app/api/equipment/[id]/route";
import {
  POST as postEquipmentMaintenance,
  PUT as putEquipmentMaintenance,
} from "@/app/api/equipment/[id]/maintenance/route";
import { POST as postEquipmentWarranty } from "@/app/api/equipment/[id]/warranty/route";

describe("AF-28 — M08 equipment write RBAC (blocks EMPLEADO and READONLY)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.user = { id: "user-emp", role: "EMPLEADO", branchId: BRANCH_A1 };
    mocks.tenant = { id: COMPANY_A, branchId: BRANCH_A1 };
    mocks.assertBranchOfCompany.mockResolvedValue(undefined);
    mocks.createEquipment.mockResolvedValue({ id: EQUIP_ID });
    mocks.getEquipmentInScope.mockResolvedValue({ id: EQUIP_ID, branchId: BRANCH_A1 });
    mocks.updateEquipment.mockResolvedValue({ id: EQUIP_ID });
    mocks.deleteEquipment.mockResolvedValue(undefined);
    mocks.scheduleMaintenance.mockResolvedValue({ id: MAINT_ID });
    mocks.getMaintenanceInScope.mockResolvedValue({ id: MAINT_ID, equipmentId: EQUIP_ID });
    mocks.completeMaintenance.mockResolvedValue({ id: MAINT_ID });
    mocks.createWarranty.mockResolvedValue({ id: "war-1" });
  });

  it("blocks EMPLEADO and READONLY from creating equipment", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const res = await postEquipment(
        new NextRequest("http://localhost/api/equipment", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Horno", equipmentCode: "HRN-01", type: "KITCHEN" }),
        }),
      );
      expect(res.status).toBe(403);
      expect(mocks.createEquipment).not.toHaveBeenCalled();
    }
  });

  it("blocks EMPLEADO and READONLY from updating or deleting equipment by id", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const putRes = await putEquipment(
        new NextRequest(`http://localhost/api/equipment/${EQUIP_ID}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Horno editado" }),
        }),
        { params: Promise.resolve({ id: EQUIP_ID }) },
      );
      expect(putRes.status).toBe(403);
      expect(mocks.updateEquipment).not.toHaveBeenCalled();

      const delRes = await deleteEquipment(
        new NextRequest(`http://localhost/api/equipment/${EQUIP_ID}`, { method: "DELETE" }),
        { params: Promise.resolve({ id: EQUIP_ID }) },
      );
      expect(delRes.status).toBe(403);
      expect(mocks.deleteEquipment).not.toHaveBeenCalled();
    }
  });

  it("blocks EMPLEADO and READONLY from scheduling or completing equipment maintenance", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const postRes = await postEquipmentMaintenance(
        new NextRequest(`http://localhost/api/equipment/${EQUIP_ID}/maintenance`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            maintenanceType: "PREVENTIVE",
            scheduledDate: "2026-12-25T10:00:00.000Z",
            description: "Limpieza general",
          }),
        }),
        { params: Promise.resolve({ id: EQUIP_ID }) },
      );
      expect(postRes.status).toBe(403);
      expect(mocks.scheduleMaintenance).not.toHaveBeenCalled();

      const putRes = await putEquipmentMaintenance(
        new NextRequest(`http://localhost/api/equipment/${EQUIP_ID}/maintenance`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ maintenanceId: MAINT_ID, workPerformed: "Hecho" }),
        }),
        { params: Promise.resolve({ id: EQUIP_ID }) },
      );
      expect(putRes.status).toBe(403);
      expect(mocks.completeMaintenance).not.toHaveBeenCalled();
    }
  });

  it("blocks EMPLEADO and READONLY from creating equipment warranties", async () => {
    for (const role of ["EMPLEADO", "READONLY"]) {
      mocks.user = { id: `u-${role}`, role, branchId: BRANCH_A1 };
      const res = await postEquipmentWarranty(
        new NextRequest(`http://localhost/api/equipment/${EQUIP_ID}/warranty`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            provider: "Fabricante",
            startDate: "2026-01-01T00:00:00.000Z",
            endDate: "2027-01-01T00:00:00.000Z",
          }),
        }),
        { params: Promise.resolve({ id: EQUIP_ID }) },
      );
      expect(res.status).toBe(403);
      expect(mocks.createWarranty).not.toHaveBeenCalled();
    }
  });
});
