import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { ApiError } from "@/lib/api/error";

const mocks = vi.hoisted(() => ({ permission: vi.fn(), scope: vi.fn(), select: vi.fn() }));
vi.mock("@/lib/rbac/abac", () => ({ requirePermissionApi: mocks.permission }));
vi.mock("@/lib/api/exception-access", () => ({ exceptionBranchScope: mocks.scope }));
vi.mock("@/lib/db", () => ({ db: { select: mocks.select } }));
import { GET } from "@/app/api/exceptions/assignees/route";

describe("directorio mínimo de responsables de excepciones", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue({ ctx: { userCompanyId: "company-a", userRole: "GERENTE", userBranchId: "branch-a" } });
    mocks.scope.mockReturnValue({ kind: "BRANCH", branchId: "branch-a" });
  });

  it("no consulta personas sin permiso", async () => {
    mocks.permission.mockRejectedValue(ApiError.forbidden("Sin permiso"));
    expect((await GET()).status).toBe(403);
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("falla cerrado para un gerente sin sucursal", async () => {
    mocks.scope.mockReturnValue({ kind: "NONE" });
    const res = await GET();
    expect(await res.json()).toEqual({ success: true, data: [] });
    expect(mocks.select).not.toHaveBeenCalled();
  });

  it("acota por empresa y sucursal, excluye bajas y selecciona solo datos de identificación", async () => {
    const orderBy = vi.fn().mockResolvedValue([{ id: "ana", name: "Ana", role: "GERENTE", branchId: "branch-a", branchName: "Centro" }]);
    const where = vi.fn().mockReturnValue({ orderBy });
    mocks.select.mockReturnValue({ from: () => ({ leftJoin: () => ({ where }) }) });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(mocks.permission).toHaveBeenCalledWith("exceptions", "read");
    expect(Object.keys(mocks.select.mock.calls[0][0]).sort()).toEqual(["branchId", "branchName", "id", "name", "role"]);
    const query = new PgDialect().sqlToQuery(where.mock.calls[0][0]);
    expect(query.params).toContain("company-a");
    expect(query.params).toContain("branch-a");
    expect(query.sql).toMatch(/deleted_at.*is null/);
  });
});
