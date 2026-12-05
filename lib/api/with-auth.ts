import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { ApiError, isApiError } from "./error";
import { hasFunctionalActorPermission } from "@/lib/permissions";
import type { FunctionalAction, FunctionalResource } from "@/lib/rbac/functional-profiles";
import type { UserRole } from "@/lib/rbac/permissions";

/**
 * Session payload after successful authentication.
 * All fields guaranteed present (no `any` casts in consuming code).
 */
export interface AuthUser {
  id: string;
  role: UserRole;
  companyId: string | null;
  branchId: string | null;
  email: string;
  name?: string;
  /** Perfil funcional persistido en servidor (`FINANZAS` | `COMPRAS` | `RH`). Nunca de cliente. */
  functionalProfile?: string | null;
}

/**
 * Lee el perfil funcional persistido directamente desde PostgreSQL (`user_functional_profiles`).
 * Nunca acepta valores de cabeceras HTTP, cookies ni payload del cliente.
 * Si la tabla aún no existe en una base previa a su migración (`42P01`), retorna `undefined`
 * (sin elevar privilegios; los endpoints que exigen perfil funcional siguen fallando cerrado).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadPersistedFunctionalProfile(
  userId: string,
  companyId: string | null,
): Promise<string | null | undefined> {
  if (!userId || !companyId || !UUID_RE.test(companyId) || typeof db?.execute !== "function") {
    return undefined;
  }
  try {
    const result = await db.execute(
      sql`SELECT profile FROM user_functional_profiles WHERE user_id = ${userId} AND company_id = ${companyId}::uuid LIMIT 1`,
    );
    const rows = Array.isArray(result)
      ? result
      : (result as { rows?: Array<{ profile?: unknown }> }).rows ?? [];
    if (rows.length === 0) return undefined;
    const raw = (rows[0] as { profile?: unknown }).profile;
    if (raw === null) return null;
    return typeof raw === "string" ? raw : "";
  } catch (err: unknown) {
    const code =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (code === "42P01") return undefined;
    throw err;
  }
}

export interface TenantAuthContext {
  user: AuthUser;
  tenantId: string;
  branchId: string | null;
}

/**
 * Authenticate the current request and extract user + tenantId from the session.
 *
 * Rules (hard, must not be violated by any handler):
 * 1. tenantId ALWAYS comes from session (`user.companyId`), NEVER from query param or body.
 * 2. userId, approvedBy, escalatedBy, createdBy ALWAYS from session, NEVER from body.
 * 3. 403 if user has no companyId (unassigned).
 */
export async function requireTenantAuth(): Promise<TenantAuthContext> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    throw ApiError.unauthorized("No session found. Please sign in.");
  }

  const user = session.user as Record<string, unknown>;

  const authUser: AuthUser = {
    id: user.id as string,
    role: (user.role as UserRole) || "EMPLEADO",
    companyId: (user.companyId as string) || null,
    branchId: (user.branchId as string) || null,
    email: user.email as string,
    name: user.name as string | undefined,
  };

  if (!authUser.companyId) {
    throw ApiError.forbidden(
      "No company assigned to your account. Please complete onboarding."
    );
  }

  if (authUser.role === "ADMIN") {
    const persistedProfile =
      process.env.DATABASE_URL || process.env.TEST_DATABASE_URL
        ? await loadPersistedFunctionalProfile(authUser.id, authUser.companyId)
        : undefined;
    if (persistedProfile !== undefined) {
      authUser.functionalProfile = persistedProfile;
    } else if (typeof user.functionalProfile === "string") {
      authUser.functionalProfile = user.functionalProfile;
    } else if (user.functionalProfile === null) {
      authUser.functionalProfile = null;
    }
  }

  return {
    user: authUser,
    tenantId: authUser.companyId,
    branchId: authUser.branchId,
  };
}

/**
 * Impone el perfil funcional persistido cuando el actor es `ADMIN` con perfil
 * asignado (o `null`/inválido -> 403, cero fallback a ADMIN).
 * Preserva roles no funcionales (`OWNER`, `SUPER_ADMIN`, `ADMIN` operativo sin perfil, etc.).
 */
export function assertFunctionalPermission<R extends FunctionalResource>(
  user: Pick<AuthUser, "role" | "functionalProfile">,
  resource: R,
  action: FunctionalAction<R>,
  message = "No tienes permisos para esta operación.",
): void {
  if (
    user.role === "ADMIN" &&
    user.functionalProfile !== undefined &&
    !hasFunctionalActorPermission(
      { role: user.role, functionalProfile: user.functionalProfile },
      resource,
      action,
    )
  ) {
    throw ApiError.forbidden(message);
  }
}

/**
 * Authenticate the current request. Does NOT require a companyId.
 * Use for endpoints where the user may not have a company yet
 * (e.g., onboarding, company creation, profile).
 */
export async function requireAuth(): Promise<{ user: AuthUser }> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session?.user) {
    throw ApiError.unauthorized("No session found. Please sign in.");
  }

  const user = session.user as Record<string, unknown>;

  return {
    user: {
      id: user.id as string,
      role: (user.role as UserRole) || "EMPLEADO",
      companyId: (user.companyId as string) || null,
      branchId: (user.branchId as string) || null,
      email: user.email as string,
      name: user.name as string | undefined,
    },
  };
}

/**
 * Authenticate AND check role membership.
 * Throws 403 if the user's role is not in the allowed list.
 */
export async function requireRoleAuth(
  allowedRoles: UserRole[]
): Promise<TenantAuthContext> {
  const ctx = await requireTenantAuth();

  if (!allowedRoles.includes(ctx.user.role)) {
    throw ApiError.forbidden(
      `Role '${ctx.user.role}' is not allowed. Required: ${allowedRoles.join(", ")}`
    );
  }

  return ctx;
}

// ---------------------------------------------------------------------------
// Higher-order wrappers for the "throw ApiError" pattern (API routes)
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ApiRouteHandler = (req: Request, ctx?: any) => Promise<Response>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AuthenticatedHandler = (req: Request, ctx: any & { auth: TenantAuthContext }) => Promise<Response>;

/**
 * Wrap an API route handler with tenant authentication.
 *
 * Usage:
 *   export const GET = withTenantAuth(async (req, { params, auth }) => {
 *     // auth.tenantId is guaranteed from session
 *     // auth.user.id is the authenticated user
 *     ...
 *   });
 *
 * The wrapper handles ApiError exceptions and returns proper JSON error responses.
 */
export function withTenantAuth(handler: AuthenticatedHandler): ApiRouteHandler {
  return async (req, ctx) => {
    try {
      const auth = await requireTenantAuth();
      // `await` OBLIGADO: un `return promise` sin await hace que el rechazo del
      // handler salte el try/catch (el catch solo ve rechazos await-eados) y
      // turbopack lo convierte en 500 genérico vacío. Detectado en T5
      // (plan-inventory-waste), 2026-08-11.
      return await handler(req, { ...ctx, auth });
    } catch (error) {
      // `isApiError` en vez de `instanceof` puro: si el error se lanzó desde otro
      // chunk con una copia distinta de la clase, instanceof falla y esto se
      // convertiría en un 500 genérico. Ver lib/api/error.ts → isApiError.
      if (isApiError(error)) {
        return Response.json(
          { success: false, error: { message: error.message, details: error.details } },
          { status: error.statusCode }
        );
      }
      console.error("[withTenantAuth] Unhandled error:", error);
      return Response.json(
        { success: false, error: { message: "Internal Server Error" } },
        { status: 500 }
      );
    }
  };
}

/**
 * Wrap a handler with authentication + role check.
 */
export function withRoleAuth(
  allowedRoles: UserRole[],
  handler: AuthenticatedHandler
): ApiRouteHandler {
  return async (req, ctx) => {
    try {
      const auth = await requireRoleAuth(allowedRoles);
      // `await` OBLIGADO — ver nota en withTenantAuth.
      return await handler(req, { ...ctx, auth });
    } catch (error) {
      // Mismo criterio que withTenantAuth: `isApiError` (ver lib/api/error.ts).
      if (isApiError(error)) {
        return Response.json(
          { success: false, error: { message: error.message, details: error.details } },
          { status: error.statusCode }
        );
      }
      console.error("[withRoleAuth] Unhandled error:", error);
      return Response.json(
        { success: false, error: { message: "Internal Server Error" } },
        { status: 500 }
      );
    }
  };
}
