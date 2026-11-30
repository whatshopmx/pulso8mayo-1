import { ApiError } from "@/lib/api/error";
import { getFiscalApiConfig } from "./fiscalapi";

/** El receptor legacy es un fixture global, no la identidad fiscal de un tenant. */
export function assertFiscalBuzonAvailable(companyId: string): void {
  const config = getFiscalApiConfig();
  const local = process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  const sandbox = process.env.FISCALAPI_ENV === "test" && config?.env === "test"
    && (config.apiUrl === "https://test.fiscalapi.com" || config.apiUrl === "https://test.fiscalapi.com/");
  const testCompany = process.env.FISCAL_BUZON_TEST_COMPANY_ID;

  if (!local || !sandbox || !testCompany || testCompany !== companyId) {
    throw ApiError.conflict(
      "La sincronización del buzón no está disponible para esta empresa. Falta habilitar su identidad fiscal.",
      { code: "FISCAL_BUZON_NOT_AVAILABLE" },
    );
  }
}
