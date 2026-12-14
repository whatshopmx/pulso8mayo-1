import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  user: { id: "actor-a", role: "ADMIN", companyId: "company-a", functionalProfile: "FINANZAS" } as {
    id: string; role: string; companyId: string; functionalProfile?: string | null;
  },
  read: vi.fn(), write: vi.fn(), insert: vi.fn(),
}));
vi.mock("@/lib/api/with-auth", () => ({ requireTenantAuth: async () => ({ user: state.user, tenantId: state.user.companyId }) }));
vi.mock("@/lib/tenant-context", () => ({ requireTenant: async () => ({ id: state.user.companyId }), requireAuth: async () => ({ user: state.user }) }));
vi.mock("@/lib/db", () => ({ db: {
  transaction: async (run: (tx: unknown) => Promise<unknown>) => {
    const { db } = await import("@/lib/db");
    return run(db);
  },
  execute: async () => undefined,
  select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }),
  insert: (...args: unknown[]) => state.insert(...args),
} }));
vi.mock("@/lib/services/tenant-config-service", () => ({
  getTenantOperatingConfig: state.read,
  invalidateTenantOperatingConfig: vi.fn(),
  upsertTenantOperatingConfig: (companyId: string, data: unknown) => state.write(companyId, data),
}));
vi.mock("@/lib/services/labor-rules-resolver", () => ({
  resolveLaborLawRules: async () => ({}), mergeCompanyLaborOverride: () => ({ rule: {}, rejectedOverrideFields: [] }),
}));
import { GET, PUT } from "@/app/api/company/operating-config/route";
beforeEach(() => {
  vi.clearAllMocks();
  state.read.mockResolvedValue({ managerAuthLimitCents: 100 });
  state.write.mockResolvedValue({ managerAuthLimitCents: 100 });
  state.insert.mockReturnValue({ values: async () => undefined });
});
it.each(["FINANZAS", "COMPRAS", "RH", "INVALID", ""])("denies config read/write for functional profile %s before database effects", async functionalProfile => {
  state.user = { id: "actor-a", role: "ADMIN", companyId: "company-a", functionalProfile };
  expect((await GET()).status).toBe(403);
  expect((await PUT({ json: async () => ({ managerAuthLimitCents: 100, reason: "Prueba explícita de autoridad" }) } as never)).status).toBe(403);
  expect(state.read).not.toHaveBeenCalled(); expect(state.write).not.toHaveBeenCalled(); expect(state.insert).not.toHaveBeenCalled();
});
it.each(["OWNER", "SUPER_ADMIN", "ADMIN", "GERENTE"])("preserves config read for operational role %s", async role => {
  state.user = { id: "actor-a", role, companyId: "company-a" };
  expect((await GET()).status).toBe(200);
});
it.each(["SUPERVISOR", "EMPLEADO"])("preserves config read denial for %s", async role => {
  state.user = { id: "actor-a", role, companyId: "company-a" };
  expect((await GET()).status).toBe(403);
});
it.each(["OWNER", "SUPER_ADMIN", "ADMIN"])("preserves config write for operational role %s", async role => {
  state.user = { id: "actor-a", role, companyId: "company-a" };
  expect((await PUT({ json: async () => ({ managerAuthLimitCents: 100, reason: "Prueba explícita de autoridad" }) } as never)).status).toBe(200);
  expect(state.write).toHaveBeenCalledWith("company-a", { managerAuthLimitCents: 100 });
});
