import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const fixture = vi.hoisted(() => ({
  role: "ADMIN",
  update: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
}));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: fixture.role, branchId: "branch" } }),
  requireTenant: async () => ({ id: "company", branchId: "branch", userId: "actor" }),
}));
vi.mock("@/lib/services/equipment-service", () => ({ equipmentService: {
  getEquipmentInScope: fixture.get,
  updateEquipment: fixture.update,
  createEquipment: fixture.create,
} }));
vi.mock("@/lib/branch-scope", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/branch-scope")>(), assertBranchOfCompany: vi.fn(),
}));
import { PUT } from "@/app/api/equipment/[id]/route";
import { POST } from "@/app/api/equipment/route";

const save = (body: object) => PUT(new NextRequest("http://localhost/api/equipment/equipment-1", {
  method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id: "equipment-1" }) });

describe("Equipment editing route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fixture.role = "ADMIN";
    fixture.get.mockResolvedValue({ id: "equipment-1", branchId: "branch" });
    fixture.update.mockImplementation(async (id, _company, data) => ({ id, ...data }));
  });
  it("updates the scoped ID and preserves precise timestamps", async () => {
    const response = await save({ name: "Horno corregido", purchaseDate: "2026-12-01T18:30:00.000Z" });
    expect(response.status).toBe(200);
    expect((await response.json()).data.id).toBe("equipment-1");
    expect(fixture.update).toHaveBeenCalledWith("equipment-1", "company", expect.objectContaining({
      name: "Horno corregido", purchaseDate: new Date("2026-12-01T18:30:00.000Z"),
    }), "actor");
  });
  it("clears optional dates explicitly, without confusing omission with removal", async () => {
    expect((await save({ purchaseDate: null, nextMaintenanceDate: null, purchasePrice: null })).status).toBe(200);
    expect(fixture.update.mock.calls[0][2]).toMatchObject({ purchaseDate: null, nextMaintenanceDate: null, purchasePrice: null });
    await save({ name: "Solo nombre" });
    expect(fixture.update.mock.calls[1][2].purchaseDate).toBeUndefined();
  });
  it("denies readonly edits before writing", async () => {
    fixture.role = "READONLY";
    expect((await save({ name: "No permitido" })).status).toBe(403);
    expect(fixture.update).not.toHaveBeenCalled();
  });
  it.each([{ purchasePrice: -1 }, { purchasePrice: 12.5 }, { purchaseDate: "2026-02-30" }, { type: "KITCHEN" }])(
    "rejects invalid create payload before any write: %j", async (invalid) => {
      const response = await POST(new NextRequest("http://localhost/api/equipment", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Horno", equipmentCode: "HOR-1", type: "OVEN", ...invalid }),
      }));
      expect(response.status).toBe(400);
      expect(fixture.create).not.toHaveBeenCalled();
    },
  );
  it("updates zero centavos without clearing the purchase price", async () => {
    expect((await save({ purchasePrice: 0 })).status).toBe(200);
    expect(fixture.update.mock.calls[0][2].purchasePrice).toBe(0);
  });
});
