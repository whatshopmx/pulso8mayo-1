/**
 * QSR-16 — lectura de comunicaciones por audiencia (P1-05).
 *
 * Antes, cualquier usuario autenticado de la empresa recibía **todas** las
 * filas de `employee_communications`: borradores, mensajes individuales de
 * otras personas y publicaciones de sucursales ajenas. La lectura de
 * destinatario y la administración de borradores no estaban separadas.
 *
 * Política única (una sola fuente para listado, conteo, detalle y recibo de
 * lectura). El alcance se decide por rol, no por lo que el cliente pida:
 *
 *  - TENANT (`SUPER_ADMIN`, `OWNER`, `ADMIN`): todo lo de su empresa, incluidos
 *    borradores de cualquier autor y de cualquier sucursal.
 *  - BRANCH_MANAGER (`GERENTE`, `SUPERVISOR`): sus propios borradores y
 *    publicaciones, las enviadas a su audiencia y las enviadas a su sucursal
 *    (supervisión de sucursal). Nunca mensajes individuales dirigidos a otros.
 *  - RECIPIENT: sólo `SENT` dirigidas a él por audiencia (individual,
 *    departamento, sucursal o empresa).
 *
 * Reglas transversales:
 *  - Empresa distinta: denegado siempre, incluso para ADMIN (el tenant manda).
 *  - `DRAFT` (o cualquier estado distinto de `SENT`): sólo lo lee su autor.
 *  - `targetRoles` no vacío restringe además por rol.
 *  - Audiencia desconocida o malformada: denegada (fail-closed).
 *  - `DEPARTMENT` usa los nombres de `employeeProfiles.department` que ya usan
 *    `announcements` y `announcement-broadcast`; sin departamento resuelto no
 *    hay coincidencia que inventar.
 *
 * `communicationVisibilityCondition` y `canReadCommunication` implementan la
 * misma política: la SQL filtra listado y conteos, la función decide detalle y
 * recibo de lectura. `tests/unit/qsr/communications-access.test.ts` compara
 * ambas sobre el mismo fixture para que no diverjan.
 */
import { and, eq, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/lib/db';
import { employeeCommunications, employeeProfiles } from '@/lib/db/schema';

export type CommunicationAudience = 'INDIVIDUAL' | 'DEPARTMENT' | 'BRANCH' | 'COMPANY';
export type CommunicationScope = 'TENANT' | 'BRANCH_MANAGER' | 'RECIPIENT';

export interface CommunicationActor {
  companyId: string;
  userId: string;
  role: string;
  branchId: string | null;
  /** Nombre del departamento del perfil; `null` si no tiene perfil o no lo declara. */
  department?: string | null;
}

export interface CommunicationRowLike {
  companyId: string;
  branchId: string | null;
  status: string | null;
  targetType: string;
  targetIds?: unknown;
  targetRoles?: unknown;
  createdBy: string;
}

const TENANT_ROLES = ['SUPER_ADMIN', 'OWNER', 'ADMIN'];
const BRANCH_MANAGER_ROLES = ['GERENTE', 'SUPERVISOR'];

/** Rol → alcance de lectura. Un rol desconocido cae en el mínimo privilegio. */
export function resolveCommunicationScope(role: string | null | undefined): CommunicationScope {
  if (!role) return 'RECIPIENT';
  if (TENANT_ROLES.includes(role)) return 'TENANT';
  if (BRANCH_MANAGER_ROLES.includes(role)) return 'BRANCH_MANAGER';
  return 'RECIPIENT';
}

const idList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

function rolesAllow(row: CommunicationRowLike, actor: CommunicationActor, scope: CommunicationScope): boolean {
  if (scope === 'TENANT') return true;
  const roles = idList(row.targetRoles);
  if (roles.length === 0) return true;
  return roles.includes(actor.role);
}

function audienceAllows(row: CommunicationRowLike, actor: CommunicationActor, scope: CommunicationScope): boolean {
  const ids = idList(row.targetIds);
  switch (row.targetType) {
    case 'COMPANY':
      return true;
    case 'BRANCH':
      if (actor.branchId && ids.includes(actor.branchId)) return true;
      // Supervisión de sucursal: el gerente ve lo publicado para su sucursal.
      return scope === 'BRANCH_MANAGER' && Boolean(actor.branchId) && row.branchId === actor.branchId;
    case 'DEPARTMENT':
      return (!row.branchId || row.branchId === actor.branchId)
        && Boolean(actor.department) && ids.includes(actor.department as string);
    case 'INDIVIDUAL':
      return ids.includes(actor.userId);
    default:
      return false;
  }
}

/**
 * ¿Puede este actor leer esta fila? Misma política que la condición SQL; se usa
 * para detalle y recibo de lectura, donde no hay una consulta que filtrar.
 */
export function canReadCommunication(actor: CommunicationActor, row: CommunicationRowLike): boolean {
  if (!actor.companyId || row.companyId !== actor.companyId) return false;
  const scope = resolveCommunicationScope(actor.role);
  if (scope === 'TENANT') return true;
  // El autor conserva acceso a lo que creó, incluidos sus borradores.
  if (row.createdBy === actor.userId) return true;
  if (row.status !== 'SENT') return false;
  return rolesAllow(row, actor, scope) && audienceAllows(row, actor, scope);
}

/** Condición Drizzle para listado, conteo y cualquier consulta paginada. */
export function communicationVisibilityCondition(actor: CommunicationActor): SQL {
  const tenant = eq(employeeCommunications.companyId, actor.companyId);
  const scope = resolveCommunicationScope(actor.role);
  if (scope === 'TENANT') return tenant as SQL;

  const author = eq(employeeCommunications.createdBy, actor.userId);
  const sent = eq(employeeCommunications.status, 'SENT');

  const targetRoles = sql`coalesce(${employeeCommunications.targetRoles}, '[]'::jsonb)`;
  const targetIds = sql`coalesce(${employeeCommunications.targetIds}, '[]'::jsonb)`;
  const includes = (value: string) => sql`${targetIds} @> ${JSON.stringify([value])}::jsonb`;

  const roles = or(
    sql`${targetRoles} = '[]'::jsonb`,
    sql`${targetRoles} @> ${JSON.stringify([actor.role])}::jsonb`,
  );

  const branchClauses: SQL[] = [];
  if (actor.branchId) {
    branchClauses.push(includes(actor.branchId) as SQL);
    if (scope === 'BRANCH_MANAGER') {
      branchClauses.push(eq(employeeCommunications.branchId, actor.branchId) as SQL);
    }
  }

  const audience = or(
    eq(employeeCommunications.targetType, 'COMPANY'),
    and(eq(employeeCommunications.targetType, 'BRANCH'),
      branchClauses.length > 0 ? or(...branchClauses) : sql`false`),
    and(eq(employeeCommunications.targetType, 'DEPARTMENT'),
      or(isNull(employeeCommunications.branchId),
        actor.branchId ? eq(employeeCommunications.branchId, actor.branchId) : sql`false`),
      actor.department ? includes(actor.department) : sql`false`),
    and(eq(employeeCommunications.targetType, 'INDIVIDUAL'), includes(actor.userId)),
  ) as SQL;

  return and(tenant, or(author, and(sent, roles, audience))) as SQL;
}

/** Gestión (crear, editar, publicar) sigue siendo de roles de mando. */
export function canManageCommunications(role: string | null | undefined): boolean {
  return resolveCommunicationScope(role) !== 'RECIPIENT';
}

/**
 * Actor de lectura a partir de la sesión. El departamento se resuelve del
 * perfil porque la audiencia `DEPARTMENT` se guarda por nombre, igual que en
 * `announcements` y `announcement-broadcast`.
 */
export async function loadCommunicationActor(input: {
  companyId: string;
  userId: string;
  role: string;
  branchId?: string | null;
}): Promise<CommunicationActor> {
  const [profile] = await db
    .select({ department: employeeProfiles.department })
    .from(employeeProfiles)
    .where(eq(employeeProfiles.userId, input.userId))
    .limit(1);
  return {
    companyId: input.companyId,
    userId: input.userId,
    role: input.role,
    branchId: input.branchId ?? null,
    department: profile?.department ?? null,
  };
}

/**
 * QSR-17 — alcance de publicación.
 *
 * La lectura por audiencia (QSR-16) no basta: si al crear o publicar se acepta
 * lo que el cliente declare, un gerente de sucursal obtiene alcance corporativo
 * omitiendo `branchId` o cambiando `targetType`. Esta validación es pura y se
 * aplica antes de escribir, con la sucursal resuelta desde la sesión.
 *
 * Reglas:
 *  - Un rol de sucursal nunca publica para toda la empresa (`COMPANY`).
 *  - Su `branchId` es siempre el suyo; pedir otro se rechaza y omitirlo no
 *    amplía el alcance (la ruta persiste el de la sesión).
 *  - `BRANCH` con ids debe ser su sucursal; sin ids significa la suya.
 *  - `INDIVIDUAL` y `DEPARTMENT` exigen al menos un destinatario: una
 *    publicación sin audiencia no se marca como enviada.
 *  - Roles sin mando no publican.
 */
export interface AnnouncementAudienceInput {
  targetType: CommunicationAudience;
  targetIds?: string[] | null;
  targetRoles?: string[] | null;
}

export type AnnouncementScopeResult =
  | { ok: true; branchId: string | null }
  | { ok: false; code: 'INSUFFICIENT_ROLE' | 'BRANCH_SCOPE' | 'AUDIENCE_REQUIRED' | 'INVALID_AUDIENCE'; message: string };

export function validateAnnouncementScope(
  actor: CommunicationActor,
  input: { branchId?: string | null; audience: AnnouncementAudienceInput },
): AnnouncementScopeResult {
  const scope = resolveCommunicationScope(actor.role);
  if (scope === 'RECIPIENT') {
    return { ok: false, code: 'INSUFFICIENT_ROLE', message: 'Tu rol no puede publicar comunicaciones.' };
  }

  const requestedBranch = input.branchId ?? null;
  let branchId: string | null = requestedBranch;
  if (scope === 'BRANCH_MANAGER') {
    if (!actor.branchId) {
      return { ok: false, code: 'BRANCH_SCOPE', message: 'Tu usuario no tiene una sucursal asignada.' };
    }
    if (requestedBranch && requestedBranch !== actor.branchId) {
      return { ok: false, code: 'BRANCH_SCOPE', message: 'Sólo puedes publicar en tu propia sucursal.' };
    }
    branchId = actor.branchId;
  }

  const ids = idList(input.audience.targetIds);
  switch (input.audience.targetType) {
    case 'COMPANY':
      if (scope === 'BRANCH_MANAGER') {
        return { ok: false, code: 'BRANCH_SCOPE', message: 'Un rol de sucursal no publica para toda la empresa.' };
      }
      return { ok: true, branchId };
    case 'BRANCH':
      if (scope === 'BRANCH_MANAGER') {
        if (ids.some(id => id !== actor.branchId)) {
          return { ok: false, code: 'BRANCH_SCOPE', message: 'La audiencia incluye otra sucursal.' };
        }
        return { ok: true, branchId };
      }
      if (ids.length === 0) {
        return { ok: false, code: 'AUDIENCE_REQUIRED', message: 'Selecciona al menos una sucursal destinataria.' };
      }
      return { ok: true, branchId };
    case 'DEPARTMENT':
    case 'INDIVIDUAL':
      if (ids.length === 0) {
        return { ok: false, code: 'AUDIENCE_REQUIRED', message: 'Selecciona al menos un destinatario.' };
      }
      return { ok: true, branchId };
    default:
      return { ok: false, code: 'INVALID_AUDIENCE', message: 'Tipo de audiencia no soportado.' };
  }
}

/** Campos editables de una comunicación: estado, autor, empresa y métricas no se tocan. */
export const EDITABLE_COMMUNICATION_FIELDS = ['title', 'content', 'isPinned', 'deliveredVia'] as const;

export function pickEditableCommunicationFields(body: Record<string, unknown>): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const field of EDITABLE_COMMUNICATION_FIELDS) {
    if (body[field] !== undefined) picked[field] = body[field];
  }
  return picked;
}
