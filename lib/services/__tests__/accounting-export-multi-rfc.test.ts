import { describe, expect, it } from "vitest";
import {
  exportQuerySchema,
  resolveExportEntityScope,
} from "@/lib/services/accounting/export-service";
import type { LegalEntityRecord } from "@/lib/services/accounting/legal-entity-service";

const now = new Date("2026-01-01T00:00:00Z");

const ENTITY_1: LegalEntityRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  companyId: "99999999-9999-4999-8999-999999999999",
  rfc: "GHR210315AB1",
  razonSocial: "Operadora Restaurante S.A. de C.V.",
  regimenFiscal: "601",
  postalCode: "06600",
  isDefault: true,
  active: true,
  createdAt: now,
  updatedAt: now,
};

const ENTITY_2: LegalEntityRecord = {
  id: "22222222-2222-4222-8222-222222222222",
  companyId: "99999999-9999-4999-8999-999999999999",
  rfc: "CED230101XY9",
  razonSocial: "CEDIS Alimentos S.A. de C.V.",
  regimenFiscal: "601",
  postalCode: "06600",
  isDefault: false,
  active: true,
  createdAt: now,
  updatedAt: now,
};

const ENTITY_NO_RFC: LegalEntityRecord = {
  ...ENTITY_1,
  rfc: null,
};

describe("Multi-RFC strict isolation in SAT / CONTPAQi / COI exports (Task 34)", () => {
  it("blocks SAT XML, CONTPAQi TXT, and Aspel COI CSV with HTTP 400 when multi-RFC company omits legalEntityId", () => {
    for (const format of ["sat_catalogo_xml", "sat_balanza_xml", "contpaqi_txt", "coi_csv"] as const) {
      expect(() =>
        resolveExportEntityScope({
          format,
          activeEntities: [ENTITY_1, ENTITY_2],
          requestedLegalEntityId: null,
          requestedViewMode: "CONSOLIDATED",
        }),
      ).toThrow(/Selecciona una razón social para exportar archivos fiscales/i);
    }
  });

  it("isolates a single RFC cleanly when legalEntityId is selected for SAT/CONTPAQi/COI", () => {
    const scope = resolveExportEntityScope({
      format: "sat_balanza_xml",
      activeEntities: [ENTITY_1, ENTITY_2],
      requestedLegalEntityId: ENTITY_2.id,
    });
    expect(scope.viewMode).toBe("FISCAL");
    expect(scope.legalEntityId).toBe(ENTITY_2.id);
    expect(scope.legalEntityRfc).toBe("CED230101XY9");
    expect(scope.excludeIntercompany).toBe(false);
  });

  it("blocks SAT/CONTPAQi/COI when the target legal entity has no RFC configured yet", () => {
    expect(() =>
      resolveExportEntityScope({
        format: "sat_catalogo_xml",
        activeEntities: [ENTITY_NO_RFC],
        requestedLegalEntityId: ENTITY_NO_RFC.id,
      }),
    ).toThrow(/Captura el RFC/i);
  });

  it("allows managerial CSV and PDF in both CONSOLIDATED and FISCAL modes", () => {
    const consolidated = resolveExportEntityScope({
      format: "csv",
      activeEntities: [ENTITY_1, ENTITY_2],
      requestedViewMode: "CONSOLIDATED",
      requestedLegalEntityId: null,
    });
    expect(consolidated.viewMode).toBe("CONSOLIDATED");
    expect(consolidated.excludeIntercompany).toBe(true);
    expect(consolidated.legalEntityId).toBeNull();

    const fiscalPdf = resolveExportEntityScope({
      format: "pdf",
      activeEntities: [ENTITY_1, ENTITY_2],
      requestedLegalEntityId: ENTITY_1.id,
    });
    expect(fiscalPdf.viewMode).toBe("FISCAL");
    expect(fiscalPdf.legalEntityRfc).toBe("GHR210315AB1");
    expect(fiscalPdf.excludeIntercompany).toBe(false);
  });

  it("parses legalEntityId and viewMode in exportQuerySchema", () => {
    const parsed = exportQuerySchema.parse({
      year: 2026,
      month: 6,
      format: "sat_balanza_xml",
      legalEntityId: ENTITY_1.id,
      viewMode: "FISCAL",
    });
    expect(parsed.legalEntityId).toBe(ENTITY_1.id);
    expect(parsed.viewMode).toBe("FISCAL");
  });
});
