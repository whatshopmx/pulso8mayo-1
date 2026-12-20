import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { exceptions, users } from "@/lib/db/schema";
import { ApiError } from "@/lib/api/error";
import {
  assertBranchOfCompany,
  resolveBranchScope,
  type BranchScope,
} from "@/lib/branch-scope";
import type { Role } from "@/lib/permissions";
import type { ExceptionRow } from "@/lib/services/exception-service";

/**
 * Alcance de sucursal para consultas de `exceptions`.
 *
 * GERENTE y SUPERVISOR quedan pinneados a su sucursal; el resto ve la empresa.
 * Un rol de sucursal sin `branchId` → `NONE` (fail-closed).
 */
export function exceptionBranchScope(
  role: Role,
  userBranchId: string | null | undefined,
): BranchScope {
  return resolveBranchScope(role, userBranchId, null);
}

/**
 * Valida y resuelve el `branchId` destino para altas o sync de excepciones.
 * - Roles acotados a sucursal quedan pinneados a su sucursal y reciben 403 si piden otra.
 * - Roles sin sucursal asignada (`NONE`) reciben 403.
 * - Roles corporativos pueden pasar `null` (nivel empresa) o un `branchId` verificado de su empresa.
 */
export async function assertExceptionBranchWritable(
  companyId: string,
  role: Role,
  userBranchId: string | null | undefined,
  requestedBranchId: string | null | undefined,
): Promise<string | null> {
  const normalized =
    requestedBranchId && requestedBranchId !== "all" ? requestedBranchId : null;
  const scope = exceptionBranchScope(role, userBranchId);

  if (scope.kind === "NONE") {
    throw ApiError.forbidden(
      "Tu usuario no tiene sucursal asignada para operar excepciones.",
    );
  }

  if (scope.kind === "BRANCH") {
    if (normalized && normalized !== scope.branchId) {
      throw ApiError.forbidden("No puedes operar excepciones de otra sucursal.");
    }
    return scope.branchId;
  }

  if (normalized) {
    await assertBranchOfCompany(companyId, normalized);
    return normalized;
  }

  return null;
}

/**
 * Valida que el responsable asignado pertenezca a la misma empresa (activo)
 * y, para roles acotados por sucursal, a la misma sucursal.
 */
export async function assertExceptionOwnerInScope(
  companyId: string,
  role: Role,
  userBranchId: string | null | undefined,
  ownerId: string,
): Promise<void> {
  const [owner] = await db
    .select({ id: users.id, branchId: users.branchId })
    .from(users)
    .where(
      and(
        eq(users.id, ownerId),
        eq(users.companyId, companyId),
        isNull(users.deletedAt),
      ),
    )
    .limit(1);

  if (!owner) {
    throw ApiError.badRequest(
      "El responsable seleccionado no pertenece a esta empresa.",
    );
  }

  const scope = exceptionBranchScope(role, userBranchId);
  if (scope.kind === "NONE") {
    throw ApiError.forbidden(
      "Tu usuario no tiene sucursal asignada para asignar responsables.",
    );
  }
  if (scope.kind === "BRANCH" && owner.branchId && owner.branchId !== scope.branchId) {
    throw ApiError.forbidden("No puedes asignar responsables de otra sucursal.");
  }
}

/**
 * Carga una excepción del tenant, respetando el alcance de sucursal.
 *
 * Devuelve `null` si no existe, si es de otra empresa o si está fuera de la
 * sucursal del actor: desde fuera no se distingue un id inexistente de uno
 * ajeno (la ruta responde 404 en ambos casos).
 */
export async function findExceptionForTenant(
  id: string,
  tenantId: string,
  branchScope: BranchScope = { kind: "ALL" },
): Promise<ExceptionRow | null> {
  if (branchScope.kind === "NONE") return null;

  const conditions = [
    eq(exceptions.id, id),
    eq(exceptions.companyId, tenantId),
  ];
  if (branchScope.kind === "BRANCH") {
    conditions.push(eq(exceptions.branchId, branchScope.branchId));
  }

  const [row] = await db
    .select()
    .from(exceptions)
    .where(and(...conditions))
    .limit(1);

  return row ?? null;
}
