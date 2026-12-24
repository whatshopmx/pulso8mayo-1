import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  role: "ADMIN", get: vi.fn(), values: vi.fn(), provider: null as null | { name: string; providerType: string; phone: string },
}));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: mocks.role, branchId: null } }),
  requireTenant: async () => ({ id: "company", branchId: null }),
}));
vi.mock("@/lib/services/equipment-service", () => ({ equipmentService: {
  getEquipmentInScope: mocks.get,
  createMaintenance: async (data: object, actor: string) => (await mocks.values({ ...data, createdBy: actor, status: "SCHEDULED" }).returning())[0],
} }));
vi.mock("@/lib/db", () => ({ db: {
  insert: () => ({ values: mocks.values }),
  select: () => ({ from: () => ({ where: () => ({ limit: async () => mocks.provider ? [mocks.provider] : [] }) }) }),
} }));
import { POST } from "@/app/api/equipment/maintenance/route";
const equipmentId = "33333333-3333-4333-8333-333333333333";
const providerId = "44444444-4444-4444-8444-444444444444";
const payload = { equipmentId, maintenanceType: "PREVENTIVE", scheduledDate: "2027-01-15T12:00:00Z", description: "Revisión", providerType: "INTERNAL", providerId: "" };
const send = (data: object = payload) => POST(new NextRequest("http://localhost/api/equipment/maintenance", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
}));
describe("Create punctual maintenance", () => {
  beforeEach(() => {
    vi.clearAllMocks(); mocks.role = "ADMIN"; mocks.provider = null;
    mocks.get.mockResolvedValue({ id: equipmentId, branchId: "branch" });
    mocks.values.mockImplementation(data => ({ returning: async () => [{ id: "order", ...data }] }));
  });
  it("normalizes an empty provider and persists only supported fields with server scope", async () => {
    expect((await send({ ...payload, companyId: "spoof", isScheduled: false, estimatedDuration: 60 })).status).toBe(201);
    const data = mocks.values.mock.calls[0][0];
    expect(data).toMatchObject({ companyId: "company", branchId: "branch", createdBy: "actor", status: "SCHEDULED", equipmentId });
    for (const field of ["providerId", "estimatedDuration", "durationMinutes", "isScheduled", "lastMaintenanceDate"]) expect(data).not.toHaveProperty(field);
  });
  it("records the authorized external provider snapshot", async () => {
    mocks.provider = { name: "Servicio externo", providerType: "EXTERNAL", phone: "5555" };
    expect((await send({ ...payload, providerType: "EXTERNAL", providerId, providerName: "untrusted" })).status).toBe(201);
    expect(mocks.values.mock.calls[0][0]).toMatchObject({ providerName: "Servicio externo", providerContact: "5555" });
  });
  it("rejects a missing, inactive or foreign-company provider without inserting", async () => {
    expect((await send({ ...payload, providerType: "EXTERNAL", providerId })).status).toBe(400);
    expect(mocks.values).not.toHaveBeenCalled();
  });
  it.each(["2026-02-30T12:00:00Z", "not-a-date", "2027-01-15"])("rejects invalid scheduled timestamp %s", async scheduledDate => {
    expect((await send({ ...payload, scheduledDate })).status).toBe(400);
    expect(mocks.values).not.toHaveBeenCalled();
  });
  it("denies readonly before insertion", async () => {
    mocks.role = "READONLY";
    expect((await send()).status).toBe(403); expect(mocks.values).not.toHaveBeenCalled();
  });
});
