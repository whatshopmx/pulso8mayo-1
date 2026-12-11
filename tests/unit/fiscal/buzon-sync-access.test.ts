import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/fiscal/cfdi-recibidos/sync/route";

const state = vi.hoisted(() => ({
  user: { id: "admin", role: "ADMIN", companyId: "aaaaaaaa-0000-4000-8000-000000000001", branchId: null },
  session: true,
  provider: vi.fn(async () => ({ id: "test-person" })),
  persist: vi.fn(async () => ({ procesadas: 0 })),
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => state.session ? { user: state.user } : null } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/services/fiscal-buzon-service", () => ({
  rfcReceptorPulso: () => "URE180429TM6",
  asegurarPersonaReceptora: state.provider,
  asegurarFiel: vi.fn(),
  asegurarReglaDescarga: async () => ({ id: "test-rule" }),
  solicitarDescarga: async () => ({ id: "test-request", estado: "TERMINADA" }),
  esperarSolicitud: vi.fn(),
  obtenerMetadatos: async () => [],
}));
vi.mock("@/lib/services/cfdi-recibidos-service", () => ({ persistirYConciliar: state.persist }));

const request = () => new Request("http://localhost/api/fiscal/cfdi-recibidos/sync", { method: "POST", body: "{}" });
afterEach(() => vi.unstubAllEnvs());
beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  state.session = true;
  state.user.role = "ADMIN";
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("FISCALAPI_ENV", "test");
  vi.stubEnv("FISCALAPI_API_URL", "https://test.fiscalapi.com");
  vi.stubEnv("FISCALAPI_API_KEY", "test-only-key");
  vi.stubEnv("FISCALAPI_TENANT", "test-only-provider-tenant");
  vi.stubEnv("FISCAL_BUZON_TEST_COMPANY_ID", state.user.companyId);
});

describe("QSR-05: el receptor global de prueba no puede sincronizar un buzón productivo", () => {
  it.each([
    ["NODE_ENV", "production"],
    ["FISCALAPI_ENV", "production", "FISCAL_BUZON_CREDENTIALS_REQUIRED"],
    ["FISCALAPI_ENV", ""],
    ["FISCALAPI_API_URL", "https://live.fiscalapi.com"],
    ["FISCALAPI_API_URL", "https://test.fiscalapi.com.attacker.invalid"],
    ["FISCAL_BUZON_TEST_COMPANY_ID", ""],
    ["FISCAL_BUZON_TEST_COMPANY_ID", "bbbbbbbb-0000-4000-8000-000000000001"],
    ["FISCALAPI_API_KEY", ""],
  ])("rechaza configuración no aislada: %s=%s sin contactar proveedor ni escribir", async (key, value, code = "FISCAL_BUZON_NOT_AVAILABLE") => {
    vi.stubEnv(key, value);
    const response = await POST(request());
    expect(response.status).toBe(409);
    expect((await response.json()).error.details.code).toBe(code);
    expect(state.provider).not.toHaveBeenCalled();
    expect(state.persist).not.toHaveBeenCalled();
  });

  it("permite el sandbox explícito sólo para la empresa de pruebas configurada", async () => {
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(state.provider).toHaveBeenCalledOnce();
    expect(state.persist).toHaveBeenCalledWith(state.user.companyId, [], "test-request");
  });

  it.each([[false, "ADMIN", 401], [true, "EMPLEADO", 403]] as const)("conserva autenticación y rol: %s/%s", async (session, role, status) => {
    state.session = session;
    state.user.role = role;
    expect((await POST(request())).status).toBe(status);
    expect(state.provider).not.toHaveBeenCalled();
    expect(state.persist).not.toHaveBeenCalled();
  });
});
