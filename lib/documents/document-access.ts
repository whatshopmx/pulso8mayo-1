import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { requireTenant } from "@/lib/tenant-context";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";

export interface DocumentActor {
  userId: string;
  role: Role;
  companyId: string;
  branchId: string | null;
}

const CORPORATE_DOC_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN"]);
const MANAGER_DOC_ROLES: ReadonlySet<Role> = new Set(["SUPER_ADMIN", "OWNER", "ADMIN", "GERENTE"]);
const TEAM_READ_DOC_ROLES: ReadonlySet<Role> = new Set([
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
]);

export function isCorporateDocumentRole(role: Role): boolean {
  return CORPORATE_DOC_ROLES.has(role);
}

export function canManageTeamDocuments(role: Role): boolean {
  return MANAGER_DOC_ROLES.has(role);
}

export function canReadTeamDocuments(role: Role): boolean {
  return TEAM_READ_DOC_ROLES.has(role);
}

export async function requireDocumentActor(req: NextRequest): Promise<DocumentActor> {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session?.user?.id) {
    throw ApiError.unauthorized("No autorizado");
  }

  const tenant = await requireTenant();
  if (!tenant?.id) {
    throw ApiError.forbidden("Empresa no asignada");
  }

  const user = session.user as { id: string; role?: string | null; branchId?: string | null };
  return {
    userId: user.id,
    role: (user.role || "EMPLEADO") as Role,
    companyId: tenant.id,
    branchId: user.branchId ?? null,
  };
}

export function assertCanManageDocuments(actor: DocumentActor): void {
  if (!canManageTeamDocuments(actor.role)) {
    throw ApiError.forbidden("No tienes permiso para gestionar documentos");
  }
}

export function assertCanReadTeamDocuments(actor: DocumentActor): void {
  if (!canReadTeamDocuments(actor.role)) {
    throw ApiError.forbidden("No tienes permiso para consultar documentos de otros empleados");
  }
}

export async function resolveDocumentBranchFilter(
  actor: DocumentActor,
  requestedBranchId: string | null,
): Promise<string | undefined> {
  const normalized = requestedBranchId && requestedBranchId !== "all" ? requestedBranchId : null;

  if (isCorporateDocumentRole(actor.role)) {
    if (normalized) {
      await assertBranchOfCompany(actor.companyId, normalized);
      return normalized;
    }
    return undefined;
  }

  const scope = resolveBranchScope(actor.role, actor.branchId, null);
  if (scope.kind !== "BRANCH") {
    throw ApiError.forbidden("No tienes una sucursal asignada para consultar documentos");
  }
  if (normalized && normalized !== scope.branchId) {
    throw ApiError.forbidden("No puedes consultar documentos de otra sucursal");
  }
  return scope.branchId;
}

export async function assertTargetUserInDocumentScope(
  actor: DocumentActor,
  targetUserId: string,
  mode: "read" | "upload",
): Promise<{ userId: string; branchId: string | null }> {
  if (targetUserId === actor.userId) {
    if (mode === "upload" && actor.role === "READONLY") {
      throw ApiError.forbidden("Tu rol de sólo lectura no puede subir documentos");
    }
    return { userId: actor.userId, branchId: actor.branchId };
  }

  if (mode === "read") {
    assertCanReadTeamDocuments(actor);
  } else {
    assertCanManageDocuments(actor);
  }

  const [target] = await db
    .select({ id: users.id, branchId: users.branchId })
    .from(users)
    .where(and(eq(users.id, targetUserId), eq(users.companyId, actor.companyId)))
    .limit(1);

  if (!target) {
    throw ApiError.notFound("Empleado no encontrado");
  }

  if (!isCorporateDocumentRole(actor.role)) {
    const scope = resolveBranchScope(actor.role, actor.branchId, null);
    if (scope.kind !== "BRANCH" || !target.branchId || target.branchId !== scope.branchId) {
      throw ApiError.forbidden("No puedes acceder a documentos de otra sucursal");
    }
  }

  return { userId: target.id, branchId: target.branchId ?? null };
}

export async function assertDocumentInScope(
  actor: DocumentActor,
  doc: { userId: string; branchId?: string | null },
  mode: "read" | "manage",
): Promise<void> {
  if (mode === "read" && doc.userId === actor.userId) {
    return;
  }

  if (mode === "read") {
    assertCanReadTeamDocuments(actor);
  } else {
    assertCanManageDocuments(actor);
  }

  if (isCorporateDocumentRole(actor.role)) {
    return;
  }

  let effectiveBranchId = doc.branchId ?? null;
  if (!effectiveBranchId) {
    const [owner] = await db
      .select({ branchId: users.branchId })
      .from(users)
      .where(and(eq(users.id, doc.userId), eq(users.companyId, actor.companyId)))
      .limit(1);
    effectiveBranchId = owner?.branchId ?? null;
  }

  const scope = resolveBranchScope(actor.role, actor.branchId, null);
  if (scope.kind !== "BRANCH" || !effectiveBranchId || effectiveBranchId !== scope.branchId) {
    throw ApiError.forbidden("No puedes acceder a documentos de otra sucursal");
  }
}
