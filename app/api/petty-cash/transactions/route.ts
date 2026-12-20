import { withRoleAuth } from "@/lib/api/with-auth";
import { ApiHandler } from "@/lib/api/response";
import { ApiError } from "@/lib/api/error";
import { assertBranchOfCompany, resolveBranchScope } from "@/lib/branch-scope";
import type { UserRole } from "@/lib/rbac/permissions";
import { getPettyCashAuditHistory } from "@/lib/services/petty-cash-service";

const PETTY_CASH_READ_ROLES: UserRole[] = [
  "SUPER_ADMIN",
  "OWNER",
  "ADMIN",
  "GERENTE",
  "SUPERVISOR",
  "READONLY",
];

/**
 * Bitácora de caja chica de una sucursal.
 *
 * Desde A17 la pantalla de Caja Chica ya no la usa: pide
 * `/api/petty-cash/consolidado`, que trae fondos y movimientos en una lectura.
 * Esta ruta se conserva para consultas puntuales por sucursal.
 *
 * El alcance se resolvió aquí de paso, porque tomaba `branchId` del query sin
 * pasarlo por la sesión: un GERENTE de Condesa podía leer el efectivo de
 * Polanco, y sin `branchId` recibía la cadena entera. La frontera de empresa sí
 * estaba (el servicio filtra por `company_id`); la de sucursal no.
 */
export const GET = withRoleAuth(PETTY_CASH_READ_ROLES, async (req, { auth }) => {
  const { searchParams } = new URL(req.url);
  const pedida = searchParams.get("branchId") || undefined;

  const scope = resolveBranchScope(auth.user.role, auth.user.branchId, pedida);

  // `NONE` niega: un rol acotado a sucursal sin sucursal asignada no debe
  // caer en el mismo `undefined` que significa "toda la empresa".
  if (scope.kind === "NONE") {
    throw ApiError.forbidden(
      "Tu usuario no tiene una sucursal asignada. Pídele a un administrador que te asigne una para ver esta información."
    );
  }

  if (scope.kind === "BRANCH") {
    await assertBranchOfCompany(auth.tenantId, scope.branchId);
  }

  const history = await getPettyCashAuditHistory(auth.tenantId, {
    branchId: scope.kind === "BRANCH" ? scope.branchId : undefined,
  });
  return ApiHandler.success(history);
});
