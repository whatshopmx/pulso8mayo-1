/**
 * CF-05.a — Contrato puro de permisos por perfil funcional (Finanzas, Compras, RH).
 *
 * Reglas de diseño:
 * - Módulo puro, libre de dependencias de DB/auth (seguro para servidor y cliente).
 * - Fail-closed por defecto: perfil ausente, vacío o desconocido deniega todo.
 * - Nunca hereda `ADMIN` ni degrada a `PERMISSIONS['ADMIN']` ante ausencia de perfil.
 * - Conserva intactas las facultades de `OWNER` / `SUPER_ADMIN` (se evalúan aparte).
 * - Separa explícitamente crear, aprobar y pagar (segregación de funciones).
 */

export const FUNCTIONAL_PROFILES = ['FINANZAS', 'COMPRAS', 'RH'] as const;
export type FunctionalProfile = (typeof FUNCTIONAL_PROFILES)[number];

export const FUNCTIONAL_RESOURCE_ACTIONS = {
  // === Dominio Finanzas ===
  accounting: ['read', 'create', 'update', 'delete', 'publish', 'reverse'],
  treasury: ['read', 'create', 'update', 'reconcile', 'execute_payment'],
  'financial-summary': ['read', 'export'],
  budgets: ['read', 'create', 'update', 'close'],
  expenses: ['read', 'create', 'update', 'approve'],
  billing: ['read', 'manage'],

  // === Dominio Compras ===
  suppliers: ['read', 'create', 'update', 'delete'],
  'purchase-orders': ['read', 'create', 'update', 'submit', 'approve'],
  receiving: ['read', 'create', 'update'],
  inventory: ['read', 'create', 'update', 'delete'],
  'invoices-ap': ['read', 'create', 'update', 'approve'],

  // === Dominio RH / Nómina ===
  employees: ['read', 'create', 'update', 'delete', 'read_salary'],
  attendance: ['read', 'create', 'update', 'approve'],
  'leave-vacations': ['read', 'create', 'update', 'approve'],
  payroll: ['read', 'create', 'update', 'approve', 'stamp', 'export', 'read_obligations'],
  users: ['read', 'create', 'update', 'delete'],

  // === Recursos corporativos / comunes ===
  profile: ['read', 'update'],
  companies: ['read', 'update'],
  branches: ['read', 'update'],
  exceptions: ['read', 'update'],
  reports: ['read', 'export'],
  incidents: ['read', 'create', 'resolve'],
  settings: ['read', 'manage'],
  executive: ['read', 'resolve', 'reason', 'refresh', 'export', 'manage'],
} as const;

export type FunctionalResource = keyof typeof FUNCTIONAL_RESOURCE_ACTIONS;
export type FunctionalAction<R extends FunctionalResource = FunctionalResource> =
  (typeof FUNCTIONAL_RESOURCE_ACTIONS)[R][number];

export type ExceptionDomain = 'BANK' | 'BUDGET' | 'WASTE' | 'RECEIVING' | 'INVOICE' | 'ABSENCE';

export interface FunctionalScopeActor {
  userId: string;
  companyId?: string | null;
  functionalProfile?: string | null;
}

export interface FunctionalScopeBranch {
  id: string;
  companyId: string;
}

export type FunctionalResourceScope =
  | { kind: 'NONE' }
  | { kind: 'OWN'; companyId: string; userId: string }
  | { kind: 'BRANCH'; companyId: string; branchId: string }
  | { kind: 'COMPANY'; companyId: string };

export interface FunctionalDataSensitivity {
  /** Lectura de PII laboral y salarios individuales de empleados. */
  canReadEmployeeSalary: boolean;
  /** Lectura de saldos bancarios, flujo de caja y P&L corporativo en texto plano. */
  canReadFinancialPlaintext: boolean;
  /** Lectura de costos de compra y precios de proveedor. */
  canReadProcurementCosts: boolean;
}

export interface FunctionalProfileSpec {
  profile: FunctionalProfile;
  label: string;
  matrixRowId: '19.5' | '19.6' | '19.7';
  /** Alcance organizacional máximo: siempre limitado al companyId del actor. */
  maxScope: 'COMPANY';
  permissions: Partial<{ [R in FunctionalResource]: readonly FunctionalAction<R>[] }>;
  /** Dominios de excepciones que este perfil puede gestionar. */
  exceptionDomains: readonly ExceptionDomain[];
  /** Reglas de sensibilidad / redacción de datos. */
  sensitivity: FunctionalDataSensitivity;
  /** Prefijos de rutas dashboard habilitadas para el perfil (consumido en CF-05.f). */
  allowedDashboardPrefixes: readonly string[];
  /** Prefijos de rutas dashboard explícitamente prohibidas para el perfil. */
  deniedDashboardPrefixes: readonly string[];
}

export const FUNCTIONAL_PROFILE_SPECS: Record<FunctionalProfile, FunctionalProfileSpec> = {
  FINANZAS: {
    profile: 'FINANZAS',
    label: 'Administración y Finanzas',
    matrixRowId: '19.5',
    maxScope: 'COMPANY',
    permissions: {
      // Propias de Finanzas
      accounting: ['read', 'create', 'update', 'delete'],
      treasury: ['read', 'create', 'update', 'reconcile', 'execute_payment'],
      'financial-summary': ['read', 'export'],
      budgets: ['read', 'create', 'update', 'close'],
      expenses: ['read', 'create', 'update', 'approve'],
      'invoices-ap': ['read', 'approve'],
      'purchase-orders': ['read', 'approve'],
      billing: ['read'],
      // Solo obligaciones netas aprobadas para tesorería (NOM-05), sin salarios ni cálculo
      payroll: ['read_obligations'],
      // Comunes acotadas
      profile: ['read', 'update'],
      companies: ['read'],
      branches: ['read'],
      exceptions: ['read', 'update'],
      reports: ['read', 'export'],
      incidents: ['read', 'create'],
    },
    exceptionDomains: ['BANK', 'BUDGET', 'INVOICE'],
    sensitivity: {
      canReadEmployeeSalary: false,
      canReadFinancialPlaintext: true,
      canReadProcurementCosts: true,
    },
    allowedDashboardPrefixes: [
      '/dashboard/finance',
      '/dashboard/budgets',
      '/dashboard/sales',
      '/dashboard/exceptions',
      '/dashboard/reports',
      '/dashboard/profile',
      '/dashboard/notifications',
    ],
    deniedDashboardPrefixes: [
      '/dashboard/labor/payroll',
      '/dashboard/compliance/payroll',
      '/dashboard/employees',
      '/dashboard/labor',
      '/dashboard/company',
      '/dashboard/executive',
    ],
  },

  COMPRAS: {
    profile: 'COMPRAS',
    label: 'Compras y Proveedores',
    matrixRowId: '19.6',
    maxScope: 'COMPANY',
    permissions: {
      // Propias de Compras (crear/enviar/recibir; NO aprobar gasto ni ejecutar pago)
      suppliers: ['read', 'create', 'update'],
      'purchase-orders': ['read', 'create', 'update', 'submit'],
      receiving: ['read', 'create', 'update'],
      inventory: ['read', 'create', 'update'],
      'invoices-ap': ['read', 'create'],
      // Comunes acotadas
      profile: ['read', 'update'],
      companies: ['read'],
      branches: ['read'],
      exceptions: ['read', 'update'],
      reports: ['read', 'export'],
      incidents: ['read', 'create'],
    },
    exceptionDomains: ['WASTE', 'RECEIVING', 'INVOICE'],
    sensitivity: {
      canReadEmployeeSalary: false,
      canReadFinancialPlaintext: false,
      canReadProcurementCosts: true,
    },
    allowedDashboardPrefixes: [
      '/dashboard/inventory',
      '/dashboard/exceptions',
      '/dashboard/reports',
      '/dashboard/profile',
      '/dashboard/notifications',
    ],
    deniedDashboardPrefixes: [
      '/dashboard/finance',
      '/dashboard/budgets',
      '/dashboard/labor/payroll',
      '/dashboard/compliance/payroll',
      '/dashboard/employees',
      '/dashboard/labor',
      '/dashboard/company',
      '/dashboard/executive',
    ],
  },

  RH: {
    profile: 'RH',
    label: 'Recursos Humanos y Nómina',
    matrixRowId: '19.7',
    maxScope: 'COMPANY',
    permissions: {
      // Propias de RH / Nómina (sin ejecución bancaria ni contabilidad)
      employees: ['read', 'create', 'update', 'read_salary'],
      attendance: ['read', 'create', 'update', 'approve'],
      'leave-vacations': ['read', 'create', 'update', 'approve'],
      payroll: ['read', 'create', 'update', 'approve', 'stamp', 'export'],
      users: ['read', 'create', 'update'],
      // Comunes acotadas
      profile: ['read', 'update'],
      companies: ['read'],
      branches: ['read'],
      exceptions: ['read', 'update'],
      reports: ['read', 'export'],
      incidents: ['read', 'create'],
    },
    exceptionDomains: ['ABSENCE'],
    sensitivity: {
      canReadEmployeeSalary: true,
      canReadFinancialPlaintext: false,
      canReadProcurementCosts: false,
    },
    allowedDashboardPrefixes: [
      '/dashboard/employees',
      '/dashboard/labor',
      '/dashboard/labor/payroll',
      '/dashboard/compliance/payroll',
      '/dashboard/team',
      '/dashboard/exceptions',
      '/dashboard/reports',
      '/dashboard/profile',
      '/dashboard/notifications',
    ],
    deniedDashboardPrefixes: [
      '/dashboard/finance',
      '/dashboard/budgets',
      '/dashboard/inventory',
      '/dashboard/company',
      '/dashboard/executive',
    ],
  },
};

export interface ApprovalSeparationRule {
  documentType: 'PURCHASE_ORDER' | 'AP_INVOICE' | 'EXPENSE' | 'PAYMENT_EXECUTION' | 'PAYROLL_SNAPSHOT';
  creatorProfiles: readonly FunctionalProfile[];
  approverProfiles: readonly FunctionalProfile[];
  executorProfiles: readonly FunctionalProfile[];
  /** Exige actorId !== approverId (segregación de funciones AUD-02). */
  requiresDistinctApprover: true;
}

/**
 * Reglas de segregación de funciones entre perfiles corporativos.
 * OWNER / SUPER_ADMIN pueden fungir como autoridad superior en casos configurados,
 * pero entre perfiles funcionales ninguna función crea, aprueba y paga por sí sola.
 */
export const APPROVAL_SEPARATION_RULES: readonly ApprovalSeparationRule[] = [
  {
    documentType: 'PURCHASE_ORDER',
    creatorProfiles: ['COMPRAS'],
    approverProfiles: ['FINANZAS'],
    executorProfiles: ['COMPRAS'],
    requiresDistinctApprover: true,
  },
  {
    documentType: 'AP_INVOICE',
    creatorProfiles: ['COMPRAS'],
    approverProfiles: ['FINANZAS'],
    executorProfiles: ['FINANZAS'],
    requiresDistinctApprover: true,
  },
  {
    documentType: 'EXPENSE',
    creatorProfiles: ['FINANZAS'],
    approverProfiles: ['FINANZAS'],
    executorProfiles: ['FINANZAS'],
    requiresDistinctApprover: true,
  },
  {
    documentType: 'PAYMENT_EXECUTION',
    creatorProfiles: ['FINANZAS'],
    approverProfiles: ['FINANZAS'],
    executorProfiles: ['FINANZAS'],
    requiresDistinctApprover: true,
  },
  {
    documentType: 'PAYROLL_SNAPSHOT',
    creatorProfiles: ['RH'],
    approverProfiles: ['RH'],
    executorProfiles: ['FINANZAS'],
    requiresDistinctApprover: true,
  },
] as const;

/** Valida estrictamente un perfil funcional; nunca normaliza a ADMIN ni acepta desconocidos. */
export function parseFunctionalProfile(value: unknown): FunctionalProfile | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if ((FUNCTIONAL_PROFILES as readonly string[]).includes(trimmed)) {
    return trimmed as FunctionalProfile;
  }
  return null;
}

/**
 * Verifica si un perfil funcional tiene permiso explícito para `resource` + `action`.
 * Fail-closed: perfil ausente/inválido, recurso desconocido o acción no listada -> false.
 */
export function hasFunctionalPermission<R extends FunctionalResource>(
  profile: string | null | undefined,
  resource: R,
  action: FunctionalAction<R> | (string & {}),
): boolean {
  const validProfile = parseFunctionalProfile(profile);
  if (!validProfile) return false;
  if (!Object.prototype.hasOwnProperty.call(FUNCTIONAL_RESOURCE_ACTIONS, resource)) {
    return false;
  }
  const catalogActions: readonly string[] = FUNCTIONAL_RESOURCE_ACTIONS[resource];
  if (!catalogActions.includes(action)) return false;

  const spec = FUNCTIONAL_PROFILE_SPECS[validProfile];
  const allowedActions = spec.permissions[resource] as readonly string[] | undefined;
  if (!allowedActions) return false;

  return allowedActions.includes(action);
}

/** Verifica si un perfil funcional puede gestionar excepciones de un dominio dado. */
export function canManageExceptionDomain(
  profile: string | null | undefined,
  domain: ExceptionDomain,
): boolean {
  const validProfile = parseFunctionalProfile(profile);
  if (!validProfile) return false;
  return FUNCTIONAL_PROFILE_SPECS[validProfile].exceptionDomains.includes(domain);
}

/** Devuelve reglas de sensibilidad de datos; fail-closed (todo false) si el perfil es inválido. */
export function getFunctionalDataSensitivity(
  profile: string | null | undefined,
): FunctionalDataSensitivity {
  const validProfile = parseFunctionalProfile(profile);
  if (!validProfile) {
    return {
      canReadEmployeeSalary: false,
      canReadFinancialPlaintext: false,
      canReadProcurementCosts: false,
    };
  }
  return FUNCTIONAL_PROFILE_SPECS[validProfile].sensitivity;
}

/**
 * Resuelve el alcance efectivo de un actor con perfil funcional.
 * - Perfil inválido/ausente o sin permiso -> NONE (nunca hereda ADMIN).
 * - `profile` (autoservicio) -> siempre OWN.
 * - Otros recursos permitidos -> COMPANY (o BRANCH si se solicita una sucursal de su empresa).
 * - Sucursal ajena a la empresa del actor -> NONE.
 */
export function resolveFunctionalScope<R extends FunctionalResource>(
  actor: FunctionalScopeActor,
  resource: R,
  action: FunctionalAction<R> | (string & {}),
  branches: readonly FunctionalScopeBranch[],
  requestedBranchId?: string | null,
): FunctionalResourceScope {
  if (!actor.userId || !actor.companyId) return { kind: 'NONE' };
  if (!hasFunctionalPermission(actor.functionalProfile, resource, action)) {
    return { kind: 'NONE' };
  }
  if (resource === 'profile') {
    return { kind: 'OWN', companyId: actor.companyId, userId: actor.userId };
  }
  if (!requestedBranchId) {
    return { kind: 'COMPANY', companyId: actor.companyId };
  }
  const belongsToCompany = branches.some(
    (b) => b.id === requestedBranchId && b.companyId === actor.companyId,
  );
  return belongsToCompany
    ? { kind: 'BRANCH', companyId: actor.companyId, branchId: requestedBranchId }
    : { kind: 'NONE' };
}

/**
 * Verifica si un aprobador puede aprobar un documento según la regla de separación.
 * Exige: perfil autorizado para aprobar, misma empresa y actor distinto al creador (SoD).
 */
export function canApproveDocument(params: {
  documentType: ApprovalSeparationRule['documentType'];
  creatorUserId: string;
  approverUserId: string;
  approverProfile: string | null | undefined;
  documentCompanyId: string;
  approverCompanyId: string | null | undefined;
}): { allowed: boolean; reason?: string } {
  const validProfile = parseFunctionalProfile(params.approverProfile);
  if (!validProfile) {
    return { allowed: false, reason: 'invalid-or-missing-functional-profile' };
  }
  if (!params.approverCompanyId || params.approverCompanyId !== params.documentCompanyId) {
    return { allowed: false, reason: 'company-mismatch' };
  }
  const rule = APPROVAL_SEPARATION_RULES.find((r) => r.documentType === params.documentType);
  if (!rule) {
    return { allowed: false, reason: 'unknown-document-type' };
  }
  if (!rule.approverProfiles.includes(validProfile)) {
    return { allowed: false, reason: 'profile-not-authorized-to-approve' };
  }
  if (rule.requiresDistinctApprover && params.creatorUserId === params.approverUserId) {
    return { allowed: false, reason: 'segregation-of-duties-violation' };
  }
  return { allowed: true };
}
