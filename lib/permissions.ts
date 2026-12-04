// `import type` a propósito: `roleEnum` solo se usa para derivar el tipo `Role`.
// Un import de valor arrastraría todo el schema de Drizzle al bundle de cualquier
// componente cliente que consuma este módulo (p. ej. la página de gastos).
import type { roleEnum } from "./db/schema";
import {
    hasFunctionalPermission,
    parseFunctionalProfile,
    type FunctionalAction,
    type FunctionalProfile,
    type FunctionalResource,
} from "./rbac/functional-profiles";

export type Role = typeof roleEnum.enumValues[number];

const CRUD = ['create', 'read', 'update', 'delete', 'manage'] as const;

// Catálogo puro: manage cubre únicamente acciones definidas para el recurso.
// Las capacidades base nunca sustituyen scope, clasificación o guardas fiscales.
export const RESOURCE_ACTIONS = {
    users: CRUD,
    companies: CRUD,
    branches: CRUD,
    workflows: [...CRUD, 'execute', 'build'],
    inventory: CRUD,
    reports: [...CRUD, 'export'],
    accounting: ['read', 'create', 'update', 'delete', 'publish', 'reverse'],
    settings: CRUD,
    billing: CRUD,
    exceptions: CRUD,
    executive: ['read', 'resolve', 'reason', 'refresh', 'export', 'manage'],
    'financial-summary': ['read'],
    payroll: CRUD,
    incidents: [...CRUD, 'resolve'],
    profile: ['read', 'update'],
} as const;

export type Resource = keyof typeof RESOURCE_ACTIONS;
export type Action = typeof RESOURCE_ACTIONS[Resource][number];

type PermissionMatrix = Record<Role, Partial<Record<Resource, Action[]>>>;

export const ROLES_HIERARCHY: Record<Role, number> = {
    'SUPER_ADMIN': 100,
    'OWNER': 95,
    'ADMIN': 90,
    'GERENTE': 80, // Manager
    'SUPERVISOR': 50,
    'EMPLEADO': 10,
    'READONLY': 0
};

/**
 * Niveles de autoridad para roles *aprobadores*.
 *
 * `expense_authorization_rules.approver_role` es una columna `text` libre
 * (schema.ts:2704) y admite `DIRECTOR_OPS`, que NO existe en `roleEnum`: ningún
 * usuario lo porta, pero una regla puede exigirlo. Se sitúa entre GERENTE (80)
 * y ADMIN (90), de modo que solo ADMIN/OWNER/SUPER_ADMIN lo satisfacen.
 *
 * Superconjunto de ROLES_HIERARCHY: todo rol de usuario sigue siendo válido aquí.
 */
export const APPROVER_ROLES_HIERARCHY: Record<string, number> = {
    ...ROLES_HIERARCHY,
    'DIRECTOR_OPS': 85,
};

/**
 * ¿La autoridad de `userRole` alcanza la exigida por `requiredRole`?
 *
 * Falla cerrado: un rol ausente del mapa deniega, en lugar de resolverse a 0 —
 * con `?? 0` un `approver_role` mal escrito volvía `requiredLevel` cero y
 * cualquiera, incluido READONLY, satisfacía la regla.
 */
export function roleIsAtLeast(userRole: string, requiredRole: string): boolean {
    const userLevel = APPROVER_ROLES_HIERARCHY[userRole];
    const requiredLevel = APPROVER_ROLES_HIERARCHY[requiredRole];

    if (userLevel === undefined || requiredLevel === undefined) {
        console.error(
            `[permissions] Rol desconocido en verificación de autoridad — se deniega. ` +
            `userRole="${userRole}" (${userLevel === undefined ? "no reconocido" : "ok"}), ` +
            `requiredRole="${requiredRole}" (${requiredLevel === undefined ? "no reconocido" : "ok"}). ` +
            `Roles válidos: ${Object.keys(APPROVER_ROLES_HIERARCHY).join(", ")}.`
        );
        return false;
    }

    return userLevel >= requiredLevel;
}

export const PERMISSIONS: PermissionMatrix = {
    'SUPER_ADMIN': {
        'accounting': ['read', 'create', 'update', 'delete', 'publish', 'reverse'],
        // Autoridad explícita; no bypass para recursos/acciones desconocidos.
        'users': ['manage'],
        'companies': ['manage'],
        'branches': ['manage'],
        'workflows': ['manage'],
        'inventory': ['manage'],
        'reports': ['manage'],
        'settings': ['manage'],
        'billing': ['manage'],
        'exceptions': ['manage'],
        'executive': ['manage'],
        'financial-summary': ['read'],
        'payroll': ['manage'],
        'incidents': ['manage'],
        'profile': ['read', 'update']
    },
    'OWNER': {
        'accounting': ['read', 'create', 'update', 'delete', 'publish', 'reverse'],
        'users': ['manage'],
        'companies': ['manage'],
        'branches': ['manage'],
        'workflows': ['manage'],
        'inventory': ['manage'],
        'reports': ['manage'],
        'settings': ['manage'],
        'billing': ['manage'],
        'exceptions': ['manage'],
        'executive': ['manage'],
        'financial-summary': ['read'],
        'payroll': ['manage'],
        'incidents': ['manage'],
        'profile': ['read', 'update']
    },
    'ADMIN': {
        'accounting': ['read', 'create', 'update', 'delete'],
        'users': ['manage'],
        'companies': ['read', 'update'],
        'branches': ['manage'],
        'workflows': ['manage'],
        'inventory': ['manage'],
        'reports': ['manage'],
        'settings': ['manage'],
        'billing': ['read'], // Cannot modify billing
        'exceptions': ['manage'],
        'executive': ['manage'],
        'financial-summary': ['read'],
        'payroll': ['manage'],
        'incidents': ['manage'],
        'profile': ['read', 'update']
    },
    'GERENTE': {
        'accounting': ['read'],
        'users': ['read', 'create', 'update'], // Can manage branch users
        'companies': ['read'],
        'branches': ['read', 'update'],
        'workflows': ['read', 'create', 'update', 'delete', 'execute', 'build'],
        'inventory': ['manage'],
        'reports': ['read', 'export'],
        'settings': ['read'],
        'billing': [],
        'exceptions': ['read', 'update'],
        'financial-summary': ['read'],
        'incidents': ['read', 'create', 'update', 'resolve'],
        'profile': ['read', 'update']
    },
    'SUPERVISOR': {
        'accounting': ['read'],
        'users': ['read'],
        'companies': ['read'],
        'branches': ['read'],
        'workflows': ['read', 'create', 'update', 'execute'], // Assignment mainly
        'inventory': ['read', 'update', 'create'],
        'reports': ['read', 'export'],
        'settings': [],
        'billing': [],
        'exceptions': ['read', 'update'],
        'incidents': ['read', 'create', 'update', 'resolve'],
        'profile': ['read', 'update']
    },
    'EMPLEADO': {
        'users': ['read'], // Can see team
        'companies': ['read'],
        'branches': ['read'],
        'workflows': ['read', 'update', 'execute'], // Execute eligible assigned steps
        'inventory': ['read'],
        'reports': [],
        'settings': [],
        'billing': [],
        'exceptions': ['read'],
        'incidents': ['read', 'create'],
        'profile': ['read', 'update']
    },
    'READONLY': {
        'accounting': ['read'],
        'users': ['read'],
        'companies': ['read'],
        'branches': ['read'],
        'workflows': ['read'],
        'inventory': ['read'],
        'reports': ['read', 'export'],
        'settings': ['read'],
        'billing': [],
        'exceptions': ['read'],
        'incidents': ['read'],
        'profile': ['read']
    }
};

/**
 * Check if a user role has permission to perform an action on a resource.
 */
export function hasPermission(userRole: Role, resource: Resource, action: Action): boolean {
    if (!Object.prototype.hasOwnProperty.call(PERMISSIONS, userRole) ||
        !Object.prototype.hasOwnProperty.call(RESOURCE_ACTIONS, resource)) return false;
    const definedActions: readonly string[] = RESOURCE_ACTIONS[resource];
    if (!definedActions.includes(action)) return false;

    const rolePermissions = PERMISSIONS[userRole];
    if (!rolePermissions) return false;

    const resourcePermissions = rolePermissions[resource];
    if (!resourcePermissions) return false;

    if (resourcePermissions.includes('manage')) return true;

    return resourcePermissions.includes(action);
}

/**
 * Check if the acting user has higher or equal authority (hierarchy) than the target role.
 * Used to prevent lower roles from modifying higher roles.
 */
export function canManageRole(actingRole: Role, targetRole: Role): boolean {
    return ROLES_HIERARCHY[actingRole] >= ROLES_HIERARCHY[targetRole];
}

/** Identidad autorizada cargada en servidor (nunca desde payload, cookie o cabecera). */
export interface ActorAuthority {
    role: Role;
    /**
     * Perfil funcional persistido en la identidad del servidor (`FINANZAS` | `COMPRAS` | `RH`).
     * - `undefined` / `null`: sin perfil funcional asignado.
     * - Cualquier otra cadena no reconocida: inválido -> falla cerrado (nunca degrada a ADMIN).
     */
    functionalProfile?: string | null;
}

export type ResolvedFunctionalProfile =
    | { status: 'UNSET'; profile: null }
    | { status: 'VALID'; profile: FunctionalProfile }
    | { status: 'INVALID'; profile: null };

/**
 * Resuelve el perfil funcional exclusivamente desde la identidad persistida en servidor.
 * Valores desconocidos o vacíos se marcan `INVALID` y jamás degradan a `ADMIN`.
 */
export function resolveAuthoritativeFunctionalProfile(
    persistedProfile: unknown,
): ResolvedFunctionalProfile {
    if (persistedProfile === undefined || persistedProfile === null) {
        return { status: 'UNSET', profile: null };
    }
    const parsed = parseFunctionalProfile(persistedProfile);
    if (!parsed) {
        return { status: 'INVALID', profile: null };
    }
    return { status: 'VALID', profile: parsed };
}

const UNRESTRICTED_CORPORATE_ROLES: ReadonlySet<Role> = new Set(['SUPER_ADMIN', 'OWNER']);

/**
 * Evalúa un recurso/acción del catálogo base (`RESOURCE_ACTIONS`) aplicando
 * el perfil funcional persistido cuando corresponde:
 * - `SUPER_ADMIN` y `OWNER` conservan sus facultades intactas sin cambios.
 * - Un valor `INVALID` en `functionalProfile` falla cerrado siempre (cero fallback a `ADMIN`).
 * - Si el actor es `ADMIN` y tiene perfil funcional `VALID`, se aplica exclusivamente
 *   la matriz del perfil funcional (sin heredar `PERMISSIONS['ADMIN']`).
 * - Si `requireFunctionalProfile` es `true` y el actor es `ADMIN` con perfil `UNSET`,
 *   falla cerrado (no obtiene `ADMIN` como fallback).
 * - Roles por debajo de `ADMIN` nunca se elevan por portar un `functionalProfile`.
 */
export function hasActorPermission(
    actor: ActorAuthority,
    resource: Resource,
    action: Action,
    opts?: { requireFunctionalProfile?: boolean },
): boolean {
    if (!Object.prototype.hasOwnProperty.call(PERMISSIONS, actor.role)) return false;

    const resolved = resolveAuthoritativeFunctionalProfile(actor.functionalProfile);
    if (resolved.status === 'INVALID') return false;

    if (UNRESTRICTED_CORPORATE_ROLES.has(actor.role)) {
        return hasPermission(actor.role, resource, action);
    }

    if (actor.role === 'ADMIN') {
        if (resolved.status === 'VALID') {
            return hasFunctionalPermission(
                resolved.profile,
                resource as FunctionalResource,
                action,
            );
        }
        if (opts?.requireFunctionalProfile) {
            return false;
        }
        return hasPermission('ADMIN', resource, action);
    }

    // Roles operativos/sucursal/colaborador nunca se elevan mediante un perfil funcional.
    if (resolved.status === 'VALID' || opts?.requireFunctionalProfile) {
        return false;
    }

    return hasPermission(actor.role, resource, action);
}

/**
 * Evalúa una capacidad del catálogo funcional (`FUNCTIONAL_RESOURCE_ACTIONS`,
 * p. ej. `treasury`, `purchase-orders`, `suppliers`, `receiving`, `payroll:read_obligations`).
 * - `SUPER_ADMIN` y `OWNER` tienen autoridad completa sobre el catálogo definido.
 * - `ADMIN` requiere perfil funcional `VALID` y autorización explícita en la matriz;
 *   perfil ausente (`UNSET`) o `INVALID` falla cerrado (nunca degrada a `ADMIN`).
 * - Otros roles fallan cerrado en esta frontera funcional corporativa.
 */
export function hasFunctionalActorPermission<R extends FunctionalResource>(
    actor: ActorAuthority,
    resource: R,
    action: FunctionalAction<R> | (string & {}),
): boolean {
    if (!Object.prototype.hasOwnProperty.call(PERMISSIONS, actor.role)) return false;

    const resolved = resolveAuthoritativeFunctionalProfile(actor.functionalProfile);
    if (resolved.status === 'INVALID') return false;

    if (UNRESTRICTED_CORPORATE_ROLES.has(actor.role)) {
        return hasFunctionalPermission('FINANZAS', resource, action) ||
            hasFunctionalPermission('COMPRAS', resource, action) ||
            hasFunctionalPermission('RH', resource, action) ||
            (Object.prototype.hasOwnProperty.call(RESOURCE_ACTIONS, resource) &&
                hasPermission(actor.role, resource as Resource, action as Action));
    }

    if (actor.role === 'ADMIN' && resolved.status === 'VALID') {
        return hasFunctionalPermission(resolved.profile, resource, action);
    }

    return false;
}
