import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ auth: vi.fn(), get: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/api/with-auth", async (original) => ({
  ...await original<typeof import("@/lib/api/with-auth")>(), requireRoleAuth: mocks.auth,
}));
vi.mock("@/lib/services/company-service", () => ({ CompanyService: { getCompany: mocks.get, updateProfileWithAudit: mocks.update } }));
import { GET, PUT } from "@/app/api/company/route";
import { ApiError } from "@/lib/api/error";
const company = { id: "company-a", name: "Grupo A", taxId: "RFC-A", stripeCustomerId: "private" };
const request = (data: unknown) => new Request("http://localhost/api/company", { method: "PUT", body: JSON.stringify(data) });
beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ tenantId: company.id, user: { id: "owner-a", role: "OWNER" } });
  mocks.get.mockResolvedValue(company); mocks.update.mockResolvedValue(company);
});
it("returns only public company fields from the authenticated tenant", async () => {
  expect((await (await GET()).json()).data).toEqual({ id: company.id, name: company.name, taxId: company.taxId, canEdit: true });
  expect(mocks.get).toHaveBeenCalledWith(company.id);
});
it.each([{}, { name: " " }, { name: "Grupo B", companyId: "company-b" }, { plan: "ENTERPRISE" }, { canEdit: true }])("rejects empty, invalid and mass-assignment input: %j", async data => {
  const response = await PUT(request({ ...data, reason:"Validación de entrada inválida" }));
  expect(response.status).toBe(400); expect(mocks.update).not.toHaveBeenCalled();
});
it.each(["FINANZAS", "COMPRAS", "RH", "INVALID"])('denies mutations for functional profile %s', async functionalProfile => {
  mocks.auth.mockResolvedValue({ tenantId: company.id, user: { role: "ADMIN", functionalProfile } });
  expect((await PUT(request({ name: "Nuevo" }))).status).toBe(403); expect(mocks.update).not.toHaveBeenCalled();
});
it.each(["FINANZAS", "COMPRAS", "RH"])('returns read-only capability for %s', async functionalProfile => {
  mocks.auth.mockResolvedValue({ tenantId: company.id, user: { role: "ADMIN", functionalProfile } });
  expect((await (await GET()).json()).data.canEdit).toBe(false);
});
it.each(["OWNER", "ADMIN"])("allows %s to update only its authenticated tenant", async role => {
  mocks.auth.mockResolvedValue({ tenantId: company.id, user: { id: "owner-a", role } });
  expect((await PUT(request({ name: " Grupo A ", taxId: " RFC-A ", reason: "  Actualización de empresa  " }))).status).toBe(200);
  expect(mocks.update).toHaveBeenCalledWith(company.id, { name: "Grupo A", taxId: "RFC-A" }, { actorId:"owner-a", reason:"Actualización de empresa" });
});
it.each([undefined,null,"", "   ", "abc", "x".repeat(1001)])("rejects invalid reason before writes: %s", async reason => {
  expect((await PUT(request({ name:"Nuevo",reason }))).status).toBe(400); expect(mocks.update).not.toHaveBeenCalled();
});
it.each([{ reason:"Motivo sin datos" },{ name:"Nuevo",reason:"Motivo válido",userId:"other" },
  {name:"Nuevo",reason:"Motivo válido",companyId:"company-b"}])("rejects metadata-only and injected identities", async body => {
  expect((await PUT(request(body))).status).toBe(400); expect(mocks.update).not.toHaveBeenCalled();
});
it("preserves session rejection before any company access", async () => {
  mocks.auth.mockRejectedValue(ApiError.unauthorized());
  expect((await GET()).status).toBe(401); expect(mocks.get).not.toHaveBeenCalled();
});
