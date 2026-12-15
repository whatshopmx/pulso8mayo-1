import { beforeEach, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
const mocks = vi.hoisted(() => ({ select: vi.fn(), insert: vi.fn(), update: vi.fn(), execute: vi.fn(), branch: vi.fn(), branches: vi.fn(), user: vi.fn(), users: vi.fn() }));
vi.mock("@/lib/db", () => {
  const mockDb = {
    select: mocks.select, insert: mocks.insert, update: mocks.update, execute: mocks.execute,
    query: { branches: { findFirst: mocks.branch, findMany: mocks.branches }, users: { findFirst: mocks.user, findMany: mocks.users } },
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(mockDb),
  };
  return { db: mockDb };
});
import { BranchService } from "@/lib/services/branch-service";
const dialect = new PgDialect();
const params = (where: unknown) => dialect.sqlToQuery(where as Parameters<PgDialect["sqlToQuery"]>[0]).params;
const branch = { id: "branch-a", companyId: "company-a", managerId: "manager-a", ownershipType: "OWNED", franchiseeUserId: null };
const foreignManager = { id: "manager-b", name: "Foreign manager", email: "foreign@example.invalid" };
beforeEach(() => {
  vi.clearAllMocks();
  mocks.branch.mockResolvedValue(branch); mocks.branches.mockResolvedValue([{ ...branch, managerId: foreignManager.id }]);
  mocks.user.mockImplementation(async ({ where }) => params(where).includes("manager-a") ? { id: "manager-a" } : params(where).includes("company-a") ? null : foreignManager);
  mocks.users.mockImplementation(async ({ where }) => params(where).includes("manager-a") ? [{ id: "manager-a" }] : params(where).includes("company-a") ? [] : [foreignManager]);
  mocks.insert.mockReturnValue({ values: vi.fn().mockReturnValue({ returning: vi.fn().mockResolvedValue([branch]) }) });
  mocks.update.mockReturnValue({ set: vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue([]) }) });
  mocks.select.mockImplementation(() => ({ from: () => ({ where: (where: unknown) => ({ limit: async () => {
    const values = params(where);
    if (!values.includes("company-a")) return [foreignManager];
    return values.includes("manager-a") ? [{ id: "manager-a" }] : [];
  } }) }) }));
});
it("rejects creation with a manager outside the branch company before inserting", async () => {
  await expect(BranchService.createBranch({ companyId: "company-a", name: "Branch", managerId: "manager-b", timezone: "America/Mexico_City" }))
    .rejects.toMatchObject({ statusCode: 400 });
  expect(mocks.insert).not.toHaveBeenCalled();
});
it("rejects reassignment to a manager from another company before updating", async () => {
  await expect(BranchService.updateBranch(branch.id, { managerId: "manager-b" }, branch.companyId))
    .rejects.toMatchObject({ statusCode: 400 });
  expect(mocks.update).not.toHaveBeenCalled();
});
it("accepts a manager belonging to the branch company", async () => {
  await expect(BranchService.createBranch({ companyId: "company-a", name: "Branch", managerId: "manager-a", timezone: "America/Mexico_City" })).resolves.toBeDefined();
  expect(mocks.insert).toHaveBeenCalledOnce();
});
it("does not expose a foreign manager attached to an existing branch", async () => {
  mocks.branch.mockResolvedValue({ ...branch, managerId: foreignManager.id });
  const result = await BranchService.getBranch(branch.id, branch.companyId);
  expect(result.manager).toBeNull(); expect(result.managerId).toBeNull();
});
it("does not expose a foreign manager in branch listings", async () => {
  const result = (await BranchService.listBranches(branch.companyId))[0];
  expect(result.manager).toBeNull(); expect(result.managerId).toBeNull();
});
it("retains an own-company manager in branch details and listings", async () => {
  mocks.branches.mockResolvedValue([branch]);
  expect((await BranchService.getBranch(branch.id, branch.companyId)).manager?.id).toBe("manager-a");
  expect((await BranchService.listBranches(branch.companyId))[0].manager?.id).toBe("manager-a");
});
it("allows clearing the manager without a new membership lookup", async () => {
  await expect(BranchService.updateBranch(branch.id, { managerId: null }, branch.companyId)).resolves.toBeDefined();
  expect(mocks.select).not.toHaveBeenCalled(); expect(mocks.update).toHaveBeenCalledOnce();
});
it("rejects an empty manager identifier rather than treating it as a clear", async () => {
  await expect(BranchService.createBranch({ companyId: "company-a", name: "Branch", managerId: "", timezone: "America/Mexico_City" }))
    .rejects.toMatchObject({ statusCode: 400 });
  expect(mocks.insert).not.toHaveBeenCalled();
});
