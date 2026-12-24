import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ list: vi.fn(), branch: vi.fn(), role: "ADMIN", userBranch: null as string | null }));
vi.mock("@/lib/tenant-context", () => ({
  requireAuth: async () => ({ user: { id: "actor", role: mocks.role, branchId: mocks.userBranch } }),
  requireTenant: async () => ({ id: "company", branchId: null }),
}));
vi.mock("@/lib/services/equipment-service", () => ({ equipmentService: { getEquipmentByScope: mocks.list } }));
vi.mock("@/lib/branch-scope", async (original) => ({
  ...await original<typeof import("@/lib/branch-scope")>(), assertBranchOfCompany: mocks.branch,
}));
import { GET } from "@/app/api/equipment/route";
const send = (query = "") => GET(new NextRequest(`http://localhost/api/equipment?${query}`));
describe("Equipment list filters", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.role = "ADMIN"; mocks.userBranch = null; mocks.list.mockResolvedValue([]); });
  it("passes combined filters without replacing the scope", async () => {
    mocks.role = "GERENTE"; mocks.userBranch = "assigned";
    expect((await send("status=ACTIVE&type=OVEN&branchId=other")).status).toBe(200);
    expect(mocks.list).toHaveBeenCalledWith({ companyId: "company", scope: { kind: "BRANCH", branchId: "assigned" }, filters: { status: "ACTIVE", type: "OVEN" } });
  });
  it("maps ALL to absence of filter", async () => {
    expect((await send("status=ALL&type=ALL")).status).toBe(200);
    expect(mocks.list.mock.calls[0][0].filters).toEqual({ status: undefined, type: undefined });
  });
  it.each(["status=INVALID", "type=KITCHEN"])("rejects invalid filter %s", async query => {
    expect((await send(query)).status).toBe(400); expect(mocks.list).not.toHaveBeenCalled();
  });
});
