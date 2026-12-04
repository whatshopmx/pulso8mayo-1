import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/permissions";
import {
  APPROVAL_SEPARATION_RULES,
  FUNCTIONAL_PROFILES,
  FUNCTIONAL_PROFILE_SPECS,
  canApproveDocument,
  canManageExceptionDomain,
  getFunctionalDataSensitivity,
  hasFunctionalPermission,
  parseFunctionalProfile,
  resolveFunctionalScope,
  type FunctionalProfile,
  type FunctionalResource,
  type FunctionalScopeBranch,
} from "@/lib/rbac/functional-profiles";

describe("CF-05.a — Política pura de permisos por perfil funcional (Finanzas, Compras, RH)", () => {
  const companyA = "11111111-1111-4111-8111-111111111111";
  const companyB = "99999999-9999-4999-8999-999999999999";
  const branchA1 = "22222222-2222-4222-8222-222222222222";
  const branchB1 = "44444444-4444-4444-8444-444444444444";

  const branches: FunctionalScopeBranch[] = [
    { id: branchA1, companyId: companyA },
    { id: branchB1, companyId: companyB },
  ];

  it("define exactamente los tres perfiles funcionales requeridos con filas de matriz 19.5–19.7", () => {
    expect(FUNCTIONAL_PROFILES).toEqual(["FINANZAS", "COMPRAS", "RH"]);
    expect(FUNCTIONAL_PROFILE_SPECS.FINANZAS.matrixRowId).toBe("19.5");
    expect(FUNCTIONAL_PROFILE_SPECS.COMPRAS.matrixRowId).toBe("19.6");
    expect(FUNCTIONAL_PROFILE_SPECS.RH.matrixRowId).toBe("19.7");
  });

  it("FINANZAS: permite operaciones financieras propias y deniega operaciones exclusivas de Compras y RH", () => {
    // Permitidas propias
    expect(hasFunctionalPermission("FINANZAS", "accounting", "create")).toBe(true);
    expect(hasFunctionalPermission("FINANZAS", "treasury", "reconcile")).toBe(true);
    expect(hasFunctionalPermission("FINANZAS", "treasury", "execute_payment")).toBe(true);
    expect(hasFunctionalPermission("FINANZAS", "financial-summary", "read")).toBe(true);
    expect(hasFunctionalPermission("FINANZAS", "budgets", "close")).toBe(true);
    expect(hasFunctionalPermission("FINANZAS", "expenses", "approve")).toBe(true);
    expect(hasFunctionalPermission("FINANZAS", "payroll", "read_obligations")).toBe(true);

    // Denegaciones cruzadas: RH / Nómina
    expect(hasFunctionalPermission("FINANZAS", "payroll", "create")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "payroll", "approve")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "payroll", "stamp")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "employees", "read_salary")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "employees", "create")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "attendance", "approve")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "leave-vacations", "approve")).toBe(false);

    // Denegaciones cruzadas: Compras
    expect(hasFunctionalPermission("FINANZAS", "suppliers", "create")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "purchase-orders", "create")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "purchase-orders", "submit")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "receiving", "create")).toBe(false);

    // Denegaciones administrativas de OWNER/ADMIN
    expect(hasFunctionalPermission("FINANZAS", "settings", "manage")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "billing", "manage")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "users", "create")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "executive", "manage")).toBe(false);
  });

  it("COMPRAS: permite abastecimiento propio y deniega tesorería, contabilidad, aprobaciones de pago y RH", () => {
    // Permitidas propias
    expect(hasFunctionalPermission("COMPRAS", "suppliers", "create")).toBe(true);
    expect(hasFunctionalPermission("COMPRAS", "purchase-orders", "create")).toBe(true);
    expect(hasFunctionalPermission("COMPRAS", "purchase-orders", "submit")).toBe(true);
    expect(hasFunctionalPermission("COMPRAS", "receiving", "create")).toBe(true);
    expect(hasFunctionalPermission("COMPRAS", "inventory", "update")).toBe(true);
    expect(hasFunctionalPermission("COMPRAS", "invoices-ap", "create")).toBe(true);

    // Separación crear/aprobar/pagar
    expect(hasFunctionalPermission("COMPRAS", "purchase-orders", "approve")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "invoices-ap", "approve")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "expenses", "approve")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "treasury", "execute_payment")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "treasury", "reconcile")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "accounting", "read")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "financial-summary", "read")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "budgets", "close")).toBe(false);

    // Denegaciones cruzadas: RH / Nómina
    expect(hasFunctionalPermission("COMPRAS", "payroll", "read")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "payroll", "read_obligations")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "employees", "read")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "employees", "read_salary")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "attendance", "read")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "leave-vacations", "read")).toBe(false);
    expect(hasFunctionalPermission("COMPRAS", "users", "create")).toBe(false);
  });

  it("RH: permite personal y nómina propios y deniega finanzas, tesorería y compras", () => {
    // Permitidas propias
    expect(hasFunctionalPermission("RH", "employees", "create")).toBe(true);
    expect(hasFunctionalPermission("RH", "employees", "read_salary")).toBe(true);
    expect(hasFunctionalPermission("RH", "attendance", "approve")).toBe(true);
    expect(hasFunctionalPermission("RH", "leave-vacations", "approve")).toBe(true);
    expect(hasFunctionalPermission("RH", "payroll", "create")).toBe(true);
    expect(hasFunctionalPermission("RH", "payroll", "approve")).toBe(true);
    expect(hasFunctionalPermission("RH", "payroll", "stamp")).toBe(true);
    expect(hasFunctionalPermission("RH", "payroll", "export")).toBe(true);
    expect(hasFunctionalPermission("RH", "users", "create")).toBe(true);

    // Denegaciones cruzadas: Finanzas / Tesorería
    expect(hasFunctionalPermission("RH", "accounting", "read")).toBe(false);
    expect(hasFunctionalPermission("RH", "treasury", "read")).toBe(false);
    expect(hasFunctionalPermission("RH", "treasury", "execute_payment")).toBe(false);
    expect(hasFunctionalPermission("RH", "financial-summary", "read")).toBe(false);
    expect(hasFunctionalPermission("RH", "budgets", "read")).toBe(false);
    expect(hasFunctionalPermission("RH", "expenses", "approve")).toBe(false);

    // Denegaciones cruzadas: Compras
    expect(hasFunctionalPermission("RH", "suppliers", "read")).toBe(false);
    expect(hasFunctionalPermission("RH", "purchase-orders", "create")).toBe(false);
    expect(hasFunctionalPermission("RH", "receiving", "create")).toBe(false);
    expect(hasFunctionalPermission("RH", "inventory", "update")).toBe(false);
    expect(hasFunctionalPermission("RH", "invoices-ap", "create")).toBe(false);
  });

  it("fail-closed: perfil ausente, vacío o desconocido nunca hereda ADMIN ni concede permisos", () => {
    const invalidProfiles: Array<string | null | undefined> = [
      null,
      undefined,
      "",
      "   ",
      "ADMIN",
      "OWNER",
      "SUPER_ADMIN",
      "FINANCE",
      "HR",
      "finanzas",
      "__proto__",
    ];

    for (const invalid of invalidProfiles) {
      expect(parseFunctionalProfile(invalid)).toBeNull();
      expect(hasFunctionalPermission(invalid, "accounting", "read")).toBe(false);
      expect(hasFunctionalPermission(invalid, "purchase-orders", "read")).toBe(false);
      expect(hasFunctionalPermission(invalid, "payroll", "read")).toBe(false);
      expect(hasFunctionalPermission(invalid, "profile", "read")).toBe(false);
      expect(canManageExceptionDomain(invalid, "BANK")).toBe(false);
      expect(getFunctionalDataSensitivity(invalid)).toEqual({
        canReadEmployeeSalary: false,
        canReadFinancialPlaintext: false,
        canReadProcurementCosts: false,
      });
    }

    // Recurso o acción no definidos en el catálogo -> false
    expect(hasFunctionalPermission("FINANZAS", "unknown-resource" as FunctionalResource, "read")).toBe(false);
    expect(hasFunctionalPermission("FINANZAS", "accounting", "nonexistent-action")).toBe(false);
    expect(hasFunctionalPermission("RH", "payroll", "execute_payment")).toBe(false);
  });

  it("resuelve alcance empresa/sucursal/propio y falla cerrado ante cruce de empresa o permiso denegado", () => {
    // Empresa completa autorizada
    expect(
      resolveFunctionalScope(
        { userId: "u-fin", companyId: companyA, functionalProfile: "FINANZAS" },
        "treasury",
        "reconcile",
        branches,
      ),
    ).toEqual({ kind: "COMPANY", companyId: companyA });

    // Acotamiento a sucursal válida de la misma empresa
    expect(
      resolveFunctionalScope(
        { userId: "u-com", companyId: companyA, functionalProfile: "COMPRAS" },
        "receiving",
        "create",
        branches,
        branchA1,
      ),
    ).toEqual({ kind: "BRANCH", companyId: companyA, branchId: branchA1 });

    // Sucursal de otra empresa -> NONE
    expect(
      resolveFunctionalScope(
        { userId: "u-com", companyId: companyA, functionalProfile: "COMPRAS" },
        "receiving",
        "create",
        branches,
        branchB1,
      ),
    ).toEqual({ kind: "NONE" });

    // Permiso cruzado denegado -> NONE aunque la empresa y sucursal sean válidas
    expect(
      resolveFunctionalScope(
        { userId: "u-rh", companyId: companyA, functionalProfile: "RH" },
        "treasury",
        "execute_payment",
        branches,
        branchA1,
      ),
    ).toEqual({ kind: "NONE" });

    // Autoservicio (`profile`) siempre es OWN, nunca COMPANY
    expect(
      resolveFunctionalScope(
        { userId: "u-rh", companyId: companyA, functionalProfile: "RH" },
        "profile",
        "update",
        branches,
      ),
    ).toEqual({ kind: "OWN", companyId: companyA, userId: "u-rh" });

    // Perfil ausente -> NONE (nunca degrada a ADMIN)
    expect(
      resolveFunctionalScope(
        { userId: "u-none", companyId: companyA, functionalProfile: null },
        "accounting",
        "read",
        branches,
      ),
    ).toEqual({ kind: "NONE" });
  });

  it("impone segregación de funciones (SoD) y autoridad por documento en aprobaciones", () => {
    expect(APPROVAL_SEPARATION_RULES.every((r) => r.requiresDistinctApprover)).toBe(true);

    // OC creada por COMPRAS -> aprobada por FINANZAS distinto en misma empresa: permitido
    expect(
      canApproveDocument({
        documentType: "PURCHASE_ORDER",
        creatorUserId: "u-compras-1",
        approverUserId: "u-finanzas-1",
        approverProfile: "FINANZAS",
        documentCompanyId: companyA,
        approverCompanyId: companyA,
      }),
    ).toEqual({ allowed: true });

    // COMPRAS no puede aprobar su propia OC ni la de otro comprador
    expect(
      canApproveDocument({
        documentType: "PURCHASE_ORDER",
        creatorUserId: "u-compras-1",
        approverUserId: "u-compras-2",
        approverProfile: "COMPRAS",
        documentCompanyId: companyA,
        approverCompanyId: companyA,
      }),
    ).toEqual({ allowed: false, reason: "profile-not-authorized-to-approve" });

    // Autoaprobación prohibida incluso con perfil autorizado
    expect(
      canApproveDocument({
        documentType: "EXPENSE",
        creatorUserId: "u-finanzas-1",
        approverUserId: "u-finanzas-1",
        approverProfile: "FINANZAS",
        documentCompanyId: companyA,
        approverCompanyId: companyA,
      }),
    ).toEqual({ allowed: false, reason: "segregation-of-duties-violation" });

    // Nómina: RH distinto puede aprobar snapshot; FINANZAS no aprueba cálculo de nómina
    expect(
      canApproveDocument({
        documentType: "PAYROLL_SNAPSHOT",
        creatorUserId: "u-rh-1",
        approverUserId: "u-rh-2",
        approverProfile: "RH",
        documentCompanyId: companyA,
        approverCompanyId: companyA,
      }),
    ).toEqual({ allowed: true });

    expect(
      canApproveDocument({
        documentType: "PAYROLL_SNAPSHOT",
        creatorUserId: "u-rh-1",
        approverUserId: "u-finanzas-1",
        approverProfile: "FINANZAS",
        documentCompanyId: companyA,
        approverCompanyId: companyA,
      }),
    ).toEqual({ allowed: false, reason: "profile-not-authorized-to-approve" });

    // Cruce de empresa prohibido
    expect(
      canApproveDocument({
        documentType: "AP_INVOICE",
        creatorUserId: "u-compras-1",
        approverUserId: "u-finanzas-b",
        approverProfile: "FINANZAS",
        documentCompanyId: companyA,
        approverCompanyId: companyB,
      }),
    ).toEqual({ allowed: false, reason: "company-mismatch" });
  });

  it("separa sensibilidad de datos, dominios de excepciones y rutas dashboard sin contradicciones", () => {
    expect(getFunctionalDataSensitivity("RH")).toEqual({
      canReadEmployeeSalary: true,
      canReadFinancialPlaintext: false,
      canReadProcurementCosts: false,
    });
    expect(getFunctionalDataSensitivity("FINANZAS")).toEqual({
      canReadEmployeeSalary: false,
      canReadFinancialPlaintext: true,
      canReadProcurementCosts: true,
    });
    expect(getFunctionalDataSensitivity("COMPRAS")).toEqual({
      canReadEmployeeSalary: false,
      canReadFinancialPlaintext: false,
      canReadProcurementCosts: true,
    });

    expect(canManageExceptionDomain("FINANZAS", "BANK")).toBe(true);
    expect(canManageExceptionDomain("FINANZAS", "ABSENCE")).toBe(false);
    expect(canManageExceptionDomain("COMPRAS", "WASTE")).toBe(true);
    expect(canManageExceptionDomain("COMPRAS", "BANK")).toBe(false);
    expect(canManageExceptionDomain("RH", "ABSENCE")).toBe(true);
    expect(canManageExceptionDomain("RH", "BUDGET")).toBe(false);

    // Ningún prefijo de dashboard puede estar simultáneamente permitido y denegado
    for (const profile of FUNCTIONAL_PROFILES as readonly FunctionalProfile[]) {
      const spec = FUNCTIONAL_PROFILE_SPECS[profile];
      const overlap = spec.allowedDashboardPrefixes.filter((p) =>
        spec.deniedDashboardPrefixes.includes(p),
      );
      expect(overlap).toEqual([]);
    }
  });

  it("mantiene intactas las facultades existentes de OWNER y SUPER_ADMIN en lib/permissions.ts", () => {
    expect(hasPermission("OWNER", "companies", "manage")).toBe(true);
    expect(hasPermission("OWNER", "payroll", "manage")).toBe(true);
    expect(hasPermission("OWNER", "accounting", "publish")).toBe(true);
    expect(hasPermission("SUPER_ADMIN", "settings", "manage")).toBe(true);
  });
});
