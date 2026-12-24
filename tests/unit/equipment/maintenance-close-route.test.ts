import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";
const mocks = vi.hoisted(() => ({ role: "ADMIN", guard: vi.fn(), close: vi.fn() }));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: mocks.role, branchId: null } }),
  requireTenant: async () => ({ id: "company", branchId: null, userId: "different-tenant-actor" }),
}));
vi.mock("@/lib/services/equipment-service", () => ({ equipmentService: { getMaintenanceInScope: mocks.guard, completeMaintenance: mocks.close } }));
import { PUT } from "@/app/api/equipment/[id]/maintenance/route";
const send = (data: object) => PUT(new NextRequest("http://localhost/api/equipment/asset/maintenance", {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ maintenanceId: "order", workPerformed: "Hecho", ...data }),
}), { params: Promise.resolve({ id: "asset" }) });
describe("Maintenance closure public contract", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.role = "ADMIN"; mocks.guard.mockResolvedValue({ id: "order" }); mocks.close.mockResolvedValue({ id: "order", status: "COMPLETED" }); });
  it("uses the scoped order and authenticated actor while preserving evidence", async () => {
    expect((await send({ partsCost: 125075, laborCost: 0, durationMinutes: 30, approvedBy: "spoof", documents: ["report.pdf"] })).status).toBe(200);
    expect(mocks.guard).toHaveBeenCalledWith({ maintenanceId: "order", equipmentId: "asset", companyId: "company", scope: { kind: "ALL" } });
    expect(mocks.close).toHaveBeenCalledWith("order", "company", expect.objectContaining({ partsCost: 125075, laborCost: 0, durationMinutes: 30, approvedBy: "actor", documents: ["report.pdf"] }), "actor");
  });
  it.each([{ partsCost: -1 }, { laborCost: 1.5 }, { totalCost: 2147483648 }, { durationMinutes: -1 }])("rejects invalid measurements %j", async payload => {
    expect((await send(payload)).status).toBe(400); expect(mocks.close).not.toHaveBeenCalled();
  });
  it.each(["EMPLEADO", "READONLY"])("denies writes for %s", async role => {
    mocks.role = role; expect((await send({})).status).toBe(403); expect(mocks.close).not.toHaveBeenCalled();
  });
  it("does not close an order outside the caller scope", async () => {
    mocks.guard.mockRejectedValue(ApiError.forbidden("Otra sucursal"));
    expect((await send({})).status).toBe(403); expect(mocks.close).not.toHaveBeenCalled();
  });
  it("returns a conflict without claiming successful closure", async () => {
    mocks.close.mockRejectedValue(ApiError.conflict("Ya cerrado con otros datos"));
    const response = await send({}); expect(response.status).toBe(409); expect((await response.json()).success).toBe(false);
  });
});
