import { describe, expect, it } from "vitest";
import {
  resolveEntityScopePolicy,
  type LegalEntityRecord,
} from "@/lib/services/accounting/legal-entity-service";

const now = new Date("2026-01-01T00:00:00Z");

const ENTITY_A: LegalEntityRecord = {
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

const ENTITY_B: LegalEntityRecord = {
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

describe("Multi-RFC Fiscal vs Consolidated scope policy (Task 33)", () => {
  it("isolates a single RFC in FISCAL mode and preserves its intercompany entries", () => {
    const scope = resolveEntityScopePolicy({
      activeEntities: [ENTITY_A, ENTITY_B],
      requestedViewMode: "FISCAL",
      requestedLegalEntityId: ENTITY_B.id,
    });
    expect(scope.viewMode).toBe("FISCAL");
    expect(scope.legalEntityId).toBe(ENTITY_B.id);
    expect(scope.legalEntityRfc).toBe("CED230101XY9");
    expect(scope.excludeIntercompany).toBe(false);
  });

  it("sums all RFCs in CONSOLIDATED mode and excludes isIntercompanyElimination journals", () => {
    const scope = resolveEntityScopePolicy({
      activeEntities: [ENTITY_A, ENTITY_B],
      requestedViewMode: "CONSOLIDATED",
      requestedLegalEntityId: null,
    });
    expect(scope.viewMode).toBe("CONSOLIDATED");
    expect(scope.legalEntityId).toBeNull();
    expect(scope.excludeIntercompany).toBe(true);
  });

  it("rejects HTTP 400 when multi-RFC company requests FISCAL or tax determination without legalEntityId", () => {
    expect(() =>
      resolveEntityScopePolicy({
        activeEntities: [ENTITY_A, ENTITY_B],
        requestedViewMode: "FISCAL",
        requestedLegalEntityId: null,
      }),
    ).toThrow(/Selecciona una razón social/i);

    expect(() =>
      resolveEntityScopePolicy({
        activeEntities: [ENTITY_A, ENTITY_B],
        requestedViewMode: "CONSOLIDATED",
        requestedLegalEntityId: null,
        requireSingleEntity: true,
        singleEntityRequiredMessage: "El IVA y las retenciones se declaran por RFC ante el SAT.",
      }),
    ).toThrow(/IVA y las retenciones/i);
  });

  it("auto-selects sole entity for single-RFC companies even when legalEntityId is omitted", () => {
    const scope = resolveEntityScopePolicy({
      activeEntities: [ENTITY_A],
      requireSingleEntity: true,
      requestedLegalEntityId: null,
    });
    expect(scope.viewMode).toBe("FISCAL");
    expect(scope.legalEntityId).toBe(ENTITY_A.id);
    expect(scope.legalEntityRfc).toBe("GHR210315AB1");
    expect(scope.excludeIntercompany).toBe(false);
  });

  it("rejects unknown or cross-tenant legalEntityId with 404", () => {
    expect(() =>
      resolveEntityScopePolicy({
        activeEntities: [ENTITY_A],
        requestedLegalEntityId: ENTITY_B.id,
      }),
    ).toThrow(/no existe o está inactiva/i);
  });
});
