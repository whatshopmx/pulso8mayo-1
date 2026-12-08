import { describe, it, expect, afterEach } from "vitest";
import { encryptCsdCredentials, decryptCsdCredentials } from "@/lib/fiscal/csd-vault";
import { assertFiscalBuzonAvailable } from "@/lib/fiscal/buzon-access";
import { construirPayloadNomina } from "@/lib/services/fiscal-service";

describe("Multi-tenant CSD/FIEL vault & Buzón SAT production access (Task 23)", () => {
  const prevEnv = {
    FISCALAPI_ENV: process.env.FISCALAPI_ENV,
    FISCAL_CSD_ENCRYPTION_KEY: process.env.FISCAL_CSD_ENCRYPTION_KEY,
    FISCAL_BUZON_PRODUCTION_ENABLED: process.env.FISCAL_BUZON_PRODUCTION_ENABLED,
  };

  afterEach(() => {
    process.env.FISCALAPI_ENV = prevEnv.FISCALAPI_ENV;
    process.env.FISCAL_CSD_ENCRYPTION_KEY = prevEnv.FISCAL_CSD_ENCRYPTION_KEY;
    process.env.FISCAL_BUZON_PRODUCTION_ENABLED = prevEnv.FISCAL_BUZON_PRODUCTION_ENABLED;
  });

  it("encrypts and decrypts CSD credentials with AES-256-GCM without plaintext leakage", () => {
    process.env.FISCAL_CSD_ENCRYPTION_KEY = "test-master-key-32-chars-minimum!!";
    const original = {
      cerBase64: "MIIFakeCerBase64==",
      keyBase64: "MIIFakeKeyBase64==",
      password: "super-secret-csd-password",
    };
    const encrypted = encryptCsdCredentials(original);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("super-secret-csd-password");
    expect(decryptCsdCredentials(encrypted)).toEqual(original);
  });

  it("fails explicitly in production payroll stamping when tenant CSD is missing", () => {
    process.env.FISCALAPI_ENV = "production";
    expect(() =>
      construirPayloadNomina({
        empleadoRfc: "GODE561231GR8",
        empleadoNombre: "Juan Pérez",
        periodo: "2026-12-01 - 2026-12-15",
        totalPercepciones: 500000,
        totalDeducciones: 50000,
      })
    ).toThrow(/certificados CSD/i);
  });

  it("uses tenant CSD and real issuer/recipient in production when configured", () => {
    process.env.FISCALAPI_ENV = "production";
    const { payload } = construirPayloadNomina({
      empleadoRfc: "GODE561231GR8",
      empleadoNombre: "Juan Pérez",
      periodo: "2026-12-01 - 2026-12-15",
      totalPercepciones: 500000,
      totalDeducciones: 50000,
      tenantFiscalIdentity: {
        companyId: "comp-1",
        tin: "GMA200101AB1",
        legalName: "GRUPO MADERA SA DE CV",
        taxRegimeCode: "601",
        zipCode: "06600",
        csd: {
          cerBase64: "CER_B64",
          keyBase64: "KEY_B64",
          password: "PASS",
        },
      },
    });
    expect((payload.issuer as any).tin).toBe("GMA200101AB1");
    expect((payload.recipient as any).tin).toBe("GODE561231GR8");
  });

  it("allows Buzón SAT in production when tenant has configured credentials", () => {
    process.env.FISCALAPI_ENV = "production";
    expect(() =>
      assertFiscalBuzonAvailable("comp-1", { hasConfiguredCredentials: true })
    ).not.toThrow();
    expect(() =>
      assertFiscalBuzonAvailable("comp-1", { hasConfiguredCredentials: false })
    ).toThrow(/credenciales CSD\/FIEL/i);
  });
});
