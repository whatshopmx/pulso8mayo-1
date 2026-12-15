import { describe, expect, it } from "vitest";
import {
  assertMultiRfcInvariant,
  createLegalEntitySchema,
  isValidMexicanRfc,
  normalizeMexicanRfc,
  updateLegalEntitySchema,
} from "@/lib/services/accounting/legal-entity-service";

describe("legal-entity-service — Mexican RFC, SAT regimen & multi-RFC invariants", () => {
  it("accepts valid 12-char (moral) and 13-char (fisica) Mexican RFCs including Ñ and &", () => {
    expect(isValidMexicanRfc("GHR210315AB1")).toBe(true);
    expect(isValidMexicanRfc("G&R210315AB1")).toBe(true);
    expect(isValidMexicanRfc("AÑR2103159K8")).toBe(true);
    expect(isValidMexicanRfc("GOHD8504124K3")).toBe(true);
    expect(normalizeMexicanRfc("  ghr210315ab1  ")).toBe("GHR210315AB1");
    expect(normalizeMexicanRfc("   ")).toBeNull();
  });

  it("rejects malformed RFCs, regimen fiscal, and postal codes", () => {
    expect(isValidMexicanRfc("ABC123")).toBe(false);
    expect(isValidMexicanRfc("GHR210315AB123")).toBe(false);

    expect(() =>
      createLegalEntitySchema.parse({
        rfc: "BADRFC",
        razonSocial: "Grupo Test S.A. de C.V.",
      }),
    ).toThrow();

    expect(() =>
      createLegalEntitySchema.parse({
        rfc: "GHR210315AB1",
        razonSocial: "Grupo Test S.A. de C.V.",
        regimenFiscal: "60",
      }),
    ).toThrow();

    expect(() =>
      createLegalEntitySchema.parse({
        rfc: "GHR210315AB1",
        razonSocial: "Grupo Test S.A. de C.V.",
        postalCode: "0660",
      }),
    ).toThrow();
  });

  it("parses valid create/update payloads and normalizes RFC to uppercase", () => {
    const parsed = createLegalEntitySchema.parse({
      rfc: " ced230101xy9 ",
      razonSocial: "  CEDIS Norte S.A. de C.V.  ",
      regimenFiscal: "601",
      postalCode: "06600",
    });
    expect(parsed.rfc).toBe("CED230101XY9");
    expect(parsed.razonSocial).toBe("CEDIS Norte S.A. de C.V.");
    expect(parsed.regimenFiscal).toBe("601");
    expect(parsed.postalCode).toBe("06600");

    const upd = updateLegalEntitySchema.parse({
      rfc: "",
      regimenFiscal: "",
      postalCode: "",
      active: true,
    });
    expect(upd.rfc).toBeNull();
    expect(upd.regimenFiscal).toBeNull();
    expect(upd.postalCode).toBeNull();
  });

  it("enforces mandatory RFC when adding a 2nd legal entity or keeping >1 active entities", () => {
    // 1st entity can have null RFC initially
    expect(() =>
      assertMultiRfcInvariant({ existingActiveCount: 0, rfc: null, isCreating: true }),
    ).not.toThrow();

    // 2nd entity MUST have a valid RFC
    expect(() =>
      assertMultiRfcInvariant({ existingActiveCount: 1, rfc: null, isCreating: true }),
    ).toThrow(/obligatorio/i);

    expect(() =>
      assertMultiRfcInvariant({ existingActiveCount: 1, rfc: "CED230101XY9", isCreating: true }),
    ).not.toThrow();

    // Cannot clear RFC on update when >1 active entities exist
    expect(() =>
      assertMultiRfcInvariant({ existingActiveCount: 2, rfc: null, isCreating: false }),
    ).toThrow(/múltiples razones sociales/i);
  });
});
