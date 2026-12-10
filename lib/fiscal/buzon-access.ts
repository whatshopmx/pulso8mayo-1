import { ApiError } from "@/lib/api/error";
import { getFiscalApiConfig } from "./fiscalapi";

export interface BuzonAccessOptions {
  /** True when the tenant has valid encrypted CSD/FIEL credentials configured in DB. */
  hasConfiguredCredentials?: boolean;
}

/**
 * Valida acceso al Buzón SAT / sincronización de CFDIs para un tenant.
 * - En producción: habilitado si la empresa tiene credenciales fiscales configuradas
 *   (o está autorizada en `FISCAL_BUZON_ENABLED_COMPANIES`).
 * - En sandbox/test: mantiene la guarda contra mezcla de RFC de prueba entre tenants.
 */
export function assertFiscalBuzonAvailable(
  companyId: string,
  options?: BuzonAccessOptions
): void {
  const config = getFiscalApiConfig();
  const isProductionApi =
    process.env.FISCALAPI_ENV === "production" ||
    process.env.FISCALAPI_ENV === "live" ||
    config?.env === "production";

  if (isProductionApi) {
    const enabledList = (process.env.FISCAL_BUZON_ENABLED_COMPANIES || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const allowedInProd =
      Boolean(options?.hasConfiguredCredentials) ||
      enabledList.includes(companyId) ||
      process.env.FISCAL_BUZON_PRODUCTION_ENABLED === "true";

    if (!allowedInProd) {
      throw ApiError.conflict(
        "La sincronización del buzón SAT requiere configurar las credenciales CSD/FIEL de la empresa.",
        { code: "FISCAL_BUZON_CREDENTIALS_REQUIRED" },
      );
    }
    return;
  }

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
