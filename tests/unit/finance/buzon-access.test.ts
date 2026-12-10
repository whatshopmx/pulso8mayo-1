import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FiscalApiConfig } from "@/lib/fiscal/fiscalapi";

const state = vi.hoisted(() => ({ config: null as FiscalApiConfig | null }));
vi.mock("@/lib/fiscal/fiscalapi", () => ({ getFiscalApiConfig: () => state.config }));
import { assertFiscalBuzonAvailable } from "@/lib/fiscal/buzon-access";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("FISCALAPI_ENV", undefined);
  vi.stubEnv("FISCAL_BUZON_ENABLED_COMPANIES", "");
  vi.stubEnv("FISCAL_BUZON_PRODUCTION_ENABLED", "false");
  vi.stubEnv("FISCAL_BUZON_TEST_COMPANY_ID", undefined);
  state.config = { env: "production", apiUrl: "https://live.fiscalapi.com", apiKey: "synthetic", tenant: "synthetic" };
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("Buzon availability follows the normalized FiscalAPI environment", () => {
  it("accepts a configured tenant when the config contract says production", () => {
    expect(() => assertFiscalBuzonAvailable("company-a", { hasConfiguredCredentials: true })).not.toThrow();
  });

  it("requires credentials for a production tenant without explicit enablement", () => {
    expect(() => assertFiscalBuzonAvailable("company-a")).toThrow("requiere configurar las credenciales");
  });

  it("honors explicit production enablement for the selected company only", () => {
    vi.stubEnv("FISCAL_BUZON_ENABLED_COMPANIES", "company-a");
    expect(() => assertFiscalBuzonAvailable("company-a")).not.toThrow();
    expect(() => assertFiscalBuzonAvailable("company-b")).toThrow();
  });

  it("keeps sandbox access limited to its test company in a local environment", () => {
    state.config = { ...state.config!, env: "test", apiUrl: "https://test.fiscalapi.com" };
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("FISCALAPI_ENV", "test");
    vi.stubEnv("FISCAL_BUZON_TEST_COMPANY_ID", "company-a");
    expect(() => assertFiscalBuzonAvailable("company-a")).not.toThrow();
    expect(() => assertFiscalBuzonAvailable("company-b")).toThrow();
  });
});
