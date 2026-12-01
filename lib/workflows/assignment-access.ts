import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { ApiError } from '@/lib/api/error';
import { resolveBranchScope } from '@/lib/branch-scope';
import { assertBranchDestino, requireExecutionAccess } from './execution-access';

/** Query selectors only narrow the authenticated actor's scope. */
export async function requireAssignmentQueryAccess(params: URLSearchParams) {
  const actor = await requireExecutionAccess('read');
  const scope = resolveBranchScope(actor.role, actor.branchId);
  if (scope.kind === 'NONE') throw ApiError.forbidden('Tu usuario no tiene sucursal asignada.');
  const userId = params.get('userId') || actor.userId;
  const branchId = params.get('branchId');
  if (actor.role === 'EMPLEADO' && (userId !== actor.userId || branchId)) {
    throw ApiError.forbidden('Sólo puedes consultar tus propias asignaciones.');
  }
  if (branchId) await assertBranchDestino(actor, branchId);

  // A branch aggregate without a user selector does not need a target user.
  if (!branchId || params.has('userId')) {
    const [target] = await db.select({ companyId: users.companyId, branchId: users.branchId })
      .from(users).where(and(eq(users.id, userId), eq(users.companyId, actor.companyId))).limit(1);
    if (!target || target.companyId !== actor.companyId ||
      (scope.kind === 'BRANCH' && target.branchId !== scope.branchId) ||
      (branchId && target.branchId !== branchId)) {
      throw ApiError.forbidden('El usuario no está disponible en tu alcance.');
    }
  }
  return { actor, userId, branchId };
}
