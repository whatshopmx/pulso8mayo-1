import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasActorPermission,
  hasFunctionalActorPermission,
  resolveAuthoritativeFunctionalProfile,
} from "@/lib/permissions";
import { ApiError } from "@/lib/api/error";

const { mockGetSession, mockHeaders, mockLoadPersistedFunctionalProfile } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockHeaders: vi.fn(),
  mockLoadPersistedFunctionalProfile: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: mockHeaders,
}));

vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: mockGetSession } },
  getSession: mockGetSession,
}));

vi.mock("@/lib/api/with-auth", () => ({
  loadPersistedFunctionalProfile: mockLoadPersistedFunctionalProfile,
}));

vi.mock("@/lib/security/audit", () => ({
  logDataAccess: vi.fn(async () => undefined),
}));

import {
  buildAccessContextFrom,
  evaluateAccess,
  requireFunctionalPermissionApi,
  requirePermissionApi,
} from "@/lib/rbac/abac";

describe("CF-05.b — Enforcement de perfil funcional persistido en autorización común", () => {
  const companyA = "11111111-1111-4111-8111-111111111111";
  const companyB = "99999999-9999-4999-8999-999999999999";

  beforeEach(() => {
    vi.clearAllMocks();
    mockHeaders.mockResolvedValue(new Headers());
    mockLoadPersistedFunctionalProfile.mockResolvedValue(undefined);
  });

  it("resuelve perfil funcional solo desde valor persistido válido y marca inválidos sin degradar a ADMIN", () => {
    expect(resolveAuthoritativeFunctionalProfile("FINANZAS")).toEqual({ status: "VALID", profile: "FINANZAS" });
    expect(resolveAuthoritativeFunctionalProfile("COMPRAS")).toEqual({ status: "VALID", profile: "COMPRAS" });
    expect(resolveAuthoritativeFunctionalProfile("RH")).toEqual({ status: "VALID", profile: "RH" });
    expect(resolveAuthoritativeFunctionalProfile(null)).toEqual({ status: "UNSET", profile: null });
    expect(resolveAuthoritativeFunctionalProfile(undefined)).toEqual({ status: "UNSET", profile: null });
    expect(resolveAuthoritativeFunctionalProfile("")).toEqual({ status: "INVALID", profile: null });
    expect(resolveAuthoritativeFunctionalProfile("ADMIN")).toEqual({ status: "INVALID", profile: null });
    expect(resolveAuthoritativeFunctionalProfile("FINANCE")).toEqual({ status: "INVALID", profile: null });
  });

  it("hasActorPermission y hasFunctionalActorPermission bloquean fallback a ADMIN y preservan OWNER/operaciones", () => {
    // ADMIN con perfil FINANZAS: permitido en accounting, denegado en payroll:create e inventory:update
    expect(hasActorPermission({ role: "ADMIN", functionalProfile: "FINANZAS" }, "accounting", "create")).toBe(true);
    expect(hasActorPermission({ role: "ADMIN", functionalProfile: "FINANZAS" }, "payroll", "create")).toBe(false);
    expect(hasActorPermission({ role: "ADMIN", functionalProfile: "FINANZAS" }, "inventory", "update")).toBe(false);

    // ADMIN con perfil inválido: falla cerrado en todo (cero fallback a ADMIN)
    expect(hasActorPermission({ role: "ADMIN", functionalProfile: "INVALID" }, "accounting", "read")).toBe(false);
    expect(hasActorPermission({ role: "ADMIN", functionalProfile: "" }, "profile", "read")).toBe(false);
    expect(hasFunctionalActorPermission({ role: "ADMIN", functionalProfile: "ADMIN" }, "treasury", "read")).toBe(false);

    // ADMIN sin perfil funcional (UNSET):
    // - Falla cerrado cuando el endpoint exige perfil funcional (sin fallback a ADMIN)
    expect(
      hasActorPermission(
        { role: "ADMIN", functionalProfile: null },
        "accounting",
        "read",
        { requireFunctionalProfile: true },
      ),
    ).toBe(false);
    expect(
      hasFunctionalActorPermission(
        { role: "ADMIN", functionalProfile: undefined },
        "treasury",
        "execute_payment",
      ),
    ).toBe(false);
    // - Mantiene facultades de operaciones corporativas cuando no se exige perfil funcional y el perfil está UNSET
    expect(hasActorPermission({ role: "ADMIN", functionalProfile: undefined }, "workflows", "manage")).toBe(true);

    // OWNER y SUPER_ADMIN mantienen sus facultades intactas
    expect(
      hasActorPermission(
        { role: "OWNER", functionalProfile: null },
        "accounting",
        "publish",
        { requireFunctionalProfile: true },
      ),
    ).toBe(true);
    expect(hasFunctionalActorPermission({ role: "OWNER", functionalProfile: null }, "treasury", "execute_payment")).toBe(true);
    expect(hasFunctionalActorPermission({ role: "SUPER_ADMIN" }, "purchase-orders", "create")).toBe(true);

    // Roles inferiores nunca se elevan por llevar un functionalProfile
    expect(hasActorPermission({ role: "EMPLEADO", functionalProfile: "FINANZAS" }, "accounting", "read")).toBe(false);
    expect(hasActorPermission({ role: "GERENTE", functionalProfile: "RH" }, "payroll", "create")).toBe(false);
    expect(hasFunctionalActorPermission({ role: "GERENTE", functionalProfile: "COMPRAS" }, "purchase-orders", "create")).toBe(false);
  });

  it("evaluateAccess impone separación de dominios y clasificación SENSITIVE/FINANCIAL por perfil", () => {
    const finCtx = buildAccessContextFrom({
      id: "u-fin",
      role: "ADMIN",
      companyId: companyA,
      functionalProfile: "FINANZAS",
    })!;
    const comCtx = buildAccessContextFrom({
      id: "u-com",
      role: "ADMIN",
      companyId: companyA,
      functionalProfile: "COMPRAS",
    })!;
    const rhCtx = buildAccessContextFrom({
      id: "u-rh",
      role: "ADMIN",
      companyId: companyA,
      functionalProfile: "RH",
    })!;

    // FINANZAS: lee FINANCIAL en texto plano, denegado en SENSITIVE (salarios/PII) y en payroll:create
    expect(evaluateAccess("financial-summary", "read", finCtx, { companyId: companyA, dataClassification: "FINANCIAL" })).toEqual({ allowed: true });
    expect(evaluateAccess("reports", "read", finCtx, { companyId: companyA, dataClassification: "SENSITIVE" })).toEqual({
      allowed: false,
      reason: "functional-profile-sensitive-denied",
    });
    expect(evaluateAccess("payroll", "create", finCtx, { companyId: companyA })).toEqual({
      allowed: false,
      reason: "functional-profile-not-permitted",
    });

    // COMPRAS: permitido en inventory:update, denegado en FINANCIAL y SENSITIVE
    expect(evaluateAccess("inventory", "update", comCtx, { companyId: companyA })).toEqual({ allowed: true });
    expect(evaluateAccess("reports", "read", comCtx, { companyId: companyA, dataClassification: "FINANCIAL" })).toEqual({
      allowed: false,
      reason: "functional-profile-financial-denied",
    });
    expect(evaluateAccess("reports", "read", comCtx, { companyId: companyA, dataClassification: "SENSITIVE" })).toEqual({
      allowed: false,
      reason: "functional-profile-sensitive-denied",
    });

    // RH: permitido en payroll:create con SENSITIVE, denegado en accounting y FINANCIAL
    expect(evaluateAccess("payroll", "create", rhCtx, { companyId: companyA, dataClassification: "SENSITIVE" })).toEqual({ allowed: true });
    expect(evaluateAccess("reports", "read", rhCtx, { companyId: companyA, dataClassification: "FINANCIAL" })).toEqual({
      allowed: false,
      reason: "functional-profile-financial-denied",
    });
    expect(evaluateAccess("accounting", "read", rhCtx, { companyId: companyA })).toEqual({
      allowed: false,
      reason: "functional-profile-not-permitted",
    });
  });

  it("requirePermissionApi y requireFunctionalPermissionApi ignoran cabeceras/cookies manipuladas del cliente", async () => {
    // El cliente envía cabeceras y cookies falsificadas intentando elevarse de COMPRAS a FINANZAS/OWNER
    mockHeaders.mockResolvedValue(
      new Headers({
        "x-functional-profile": "FINANZAS",
        "x-pulso-functional-profile": "FINANZAS",
        "x-user-role": "OWNER",
        cookie: "functional_profile=FINANZAS; pulso_role=OWNER",
      }),
    );

    // La identidad persistida en sesión dice COMPRAS
    mockGetSession.mockResolvedValue({
      user: {
        id: "u-compras",
        email: "compras@empresa-a.mx",
        role: "ADMIN",
        companyId: companyA,
        branchId: null,
        functionalProfile: "COMPRAS",
      },
    });

    // Acción propia de COMPRAS -> permitida
    const allowed = await requireFunctionalPermissionApi("purchase-orders", "create", {
      targetCompanyId: companyA,
    });
    expect(allowed.decision.allowed).toBe(true);
    expect(allowed.ctx.functionalProfile).toBe("COMPRAS");

    // Acción exclusiva de FINANZAS -> 403 pese a cabeceras/cookies manipuladas
    await expect(
      requireFunctionalPermissionApi("treasury", "execute_payment", {
        targetCompanyId: companyA,
      }),
    ).rejects.toThrow(ApiError);

    await expect(
      requirePermissionApi("accounting", "create", {
        requireFunctionalProfile: true,
        classification: "FINANCIAL",
      }),
    ).rejects.toMatchObject({ statusCode: 403, message: "functional-profile-not-permitted" });
  });

  it("requireFunctionalPermissionApi rechaza ADMIN sin perfil funcional (cero fallback), cruce de empresa y perfil corrupto", async () => {
    // ADMIN sin perfil funcional -> 403 en frontera funcional
    mockGetSession.mockResolvedValue({
      user: {
        id: "u-admin-no-profile",
        email: "admin@empresa-a.mx",
        role: "ADMIN",
        companyId: companyA,
        branchId: null,
        functionalProfile: null,
      },
    });
    await expect(
      requireFunctionalPermissionApi("treasury", "reconcile", { targetCompanyId: companyA }),
    ).rejects.toMatchObject({ statusCode: 403, message: "functional-profile-not-permitted" });

    // Perfil corrupto -> 403 invalid-functional-profile
    mockGetSession.mockResolvedValue({
      user: {
        id: "u-corrupt",
        email: "corrupt@empresa-a.mx",
        role: "ADMIN",
        companyId: companyA,
        branchId: null,
        functionalProfile: "SUPER_FINANZAS",
      },
    });
    await expect(
      requireFunctionalPermissionApi("treasury", "read", { targetCompanyId: companyA }),
    ).rejects.toMatchObject({ statusCode: 403, message: "invalid-functional-profile" });

    // Cruce de empresa con perfil válido -> 403 company-out-of-scope
    mockGetSession.mockResolvedValue({
      user: {
        id: "u-fin",
        email: "finanzas@empresa-a.mx",
        role: "ADMIN",
        companyId: companyA,
        branchId: null,
        functionalProfile: "FINANZAS",
      },
    });
    await expect(
      requireFunctionalPermissionApi("treasury", "reconcile", { targetCompanyId: companyB }),
    ).rejects.toMatchObject({ statusCode: 403, message: "company-out-of-scope" });

    // OWNER sin functionalProfile conserva autoridad completa en su empresa
    mockGetSession.mockResolvedValue({
      user: {
        id: "u-owner",
        email: "owner@empresa-a.mx",
        role: "OWNER",
        companyId: companyA,
        branchId: null,
      },
    });
    const ownerRes = await requireFunctionalPermissionApi("treasury", "execute_payment", {
      targetCompanyId: companyA,
    });
    expect(ownerRes.decision.allowed).toBe(true);
  });

  it("CF-05.g1: requirePermissionApi consulta loadPersistedFunctionalProfile para ADMIN sin campo en sesión (cubre rutas ABAC)", async () => {
    // Sesión sin functionalProfile (como devuelve Better Auth por defecto); la BD devuelve COMPRAS
    mockGetSession.mockResolvedValue({
      user: {
        id: "u-admin-compras",
        email: "compras@empresa-a.mx",
        role: "ADMIN",
        companyId: companyA,
        branchId: null,
      },
    });
    mockLoadPersistedFunctionalProfile.mockResolvedValue("COMPRAS");

    // Ruta ABAC financiera (p. ej. /api/finance/pnl, /api/finance/bank-accounts, /api/finance/treasury) -> 403
    await expect(
      requirePermissionApi("reports", "read", { classification: "FINANCIAL" }),
    ).rejects.toMatchObject({ statusCode: 403, message: "functional-profile-financial-denied" });
    expect(mockLoadPersistedFunctionalProfile).toHaveBeenCalledWith("u-admin-compras", companyA);

    // Ruta ABAC sensible de nómina (p. ej. /api/payroll/export) -> 403 para FINANZAS, 200 para RH
    mockLoadPersistedFunctionalProfile.mockResolvedValue("FINANZAS");
    await expect(
      requirePermissionApi("reports", "read", { classification: "SENSITIVE" }),
    ).rejects.toMatchObject({ statusCode: 403, message: "functional-profile-sensitive-denied" });

    // FINANZAS sí lee rutas ABAC FINANCIAL
    const finAllowed = await requirePermissionApi("reports", "read", { classification: "FINANCIAL" });
    expect(finAllowed.decision.allowed).toBe(true);
    expect(finAllowed.ctx.functionalProfile).toBe("FINANZAS");

    // RH sí lee rutas ABAC SENSITIVE, pero es bloqueado en FINANCIAL
    mockLoadPersistedFunctionalProfile.mockResolvedValue("RH");
    const rhAllowed = await requirePermissionApi("reports", "read", { classification: "SENSITIVE" });
    expect(rhAllowed.decision.allowed).toBe(true);
    expect(rhAllowed.ctx.functionalProfile).toBe("RH");

    await expect(
      requirePermissionApi("reports", "read", { classification: "FINANCIAL" }),
    ).rejects.toMatchObject({ statusCode: 403, message: "functional-profile-financial-denied" });
  });
});
