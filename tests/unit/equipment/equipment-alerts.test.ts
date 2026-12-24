import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ role: "ADMIN", branchId: null as string | null, list: vi.fn(), change: vi.fn(), assertBranch: vi.fn() }));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: mocks.role, branchId: mocks.branchId } }),
  requireTenant: async () => ({ id: "company", branchId: null }),
}));
vi.mock("@/lib/branch-scope", async original => ({ ...await original<typeof import("@/lib/branch-scope")>(), assertBranchOfCompany: mocks.assertBranch }));
vi.mock("@/lib/services/equipment-alert-service", () => ({ listEquipmentAlerts: mocks.list, changeEquipmentAlert: mocks.change }));
import { GET } from "@/app/api/equipment/alerts/route";
import { PATCH } from "@/app/api/equipment/alerts/[id]/route";
const id = "33333333-3333-4333-8333-333333333333";
const patch = (body: object) => PATCH(new NextRequest(`http://localhost/api/equipment/alerts/${id}?branchId=ALL`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
describe("Equipment alert API authorization", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.role = "ADMIN"; mocks.branchId = null; mocks.list.mockResolvedValue([]); mocks.change.mockResolvedValue({ id }); });
  it("lists within the assigned branch despite ALL and derives write permission", async () => {
    mocks.role = "GERENTE"; mocks.branchId = "assigned";
    const response = await GET(new NextRequest("http://localhost/api/equipment/alerts?branchId=ALL"));
    expect(response.status).toBe(200); expect(mocks.list).toHaveBeenCalledWith("company", { kind: "BRANCH", branchId: "assigned" });
  });
  it("distinguishes an unassigned branch role", async () => {
    mocks.role = "GERENTE";
    const response = await GET(new NextRequest("http://localhost/api/equipment/alerts"));
    expect((await response.json()).data).toMatchObject({ scope: { kind: "NONE" }, canWrite: false });
  });
  it.each(["READONLY", "EMPLEADO"])("rejects mutation for %s before writing", async role => {
    mocks.role = role; expect((await patch({ action: "ACKNOWLEDGE" })).status).toBe(403); expect(mocks.change).not.toHaveBeenCalled();
  });
  it("gets company and actor exclusively from auth", async () => {
    expect((await patch({ action: "RESOLVE", notes: " Hecho ", companyId: "other", actorId: "spoof" })).status).toBe(200);
    expect(mocks.change).toHaveBeenCalledWith({ id, companyId: "company", scope: { kind: "ALL" }, actorId: "actor", action: "RESOLVE", notes: "Hecho" });
  });
  it("rejects unknown actions", async () => {
    expect((await patch({ action: "DELETE" })).status).toBe(400); expect(mocks.change).not.toHaveBeenCalled();
  });
});
