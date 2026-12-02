import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const state = vi.hoisted(() => ({
  actor: { userId: 'pedro', role: 'EMPLEADO', companyId: 'company-a', branchId: 'condesa' } as {
    userId: string; role: string; companyId: string; branchId: string | null;
  },
  target: { companyId: 'company-a', branchId: 'condesa' } as { companyId: string; branchId: string | null } | null,
  signedIn: true,
  predicate: null as SQL | null,
  joins: [] as SQL[],
  list: vi.fn(async () => []), stats: vi.fn(async () => ({ total: 0 })), branchStats: vi.fn(async () => ({ totalAssignments: 0 })),
  current: { assignment: { id: 'a', assignedTo: 'pedro' }, instance: { id: 'i', branchId: 'condesa', assigneeId: 'pedro', status: 'PENDING' } },
  update: vi.fn(async () => ({ id: 'a', status: 'STARTED' })),
  count: vi.fn(async () => 405),
}));
vi.mock('@/lib/auth', () => ({ auth: { api: { getSession: async () => state.signedIn ? { user: { id: state.actor.userId, ...state.actor } } : null } } }));
vi.mock('@/lib/rbac/abac', async () => {
  const { ApiError } = await import('@/lib/api/error');
  return { requirePermissionApi: async (_resource: string, action: string) => {
    if (!state.signedIn) throw ApiError.unauthorized();
    if (action === 'update' && state.actor.role === 'READONLY') throw ApiError.forbidden('Sólo lectura');
    return { user: { id: state.actor.userId, ...state.actor } };
  } };
});
vi.mock('@/lib/db', () => ({ db: { select: (fields?: Record<string, unknown>) => {
  const query = { from: () => query, leftJoin: (_table: unknown, condition: SQL) => { state.joins.push(condition); return query; }, innerJoin: () => query, $dynamic: () => query,
    where: (predicate: SQL) => { state.predicate = predicate; return query; },
    limit: () => query, offset: () => query, orderBy: () => query,
    then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(fields?.assignment ? [] : fields?.total ? [{ total: 405 }] : state.target ? [state.target] : []).then(resolve),
  };
  return query;
} } }));
vi.mock('@/lib/branch-scope', async (original) => ({
  ...await original<typeof import('@/lib/branch-scope')>(),
  assertBranchOfCompany: vi.fn(async (company: string, branch: string) => {
    if (company !== 'company-a' || branch === 'foreign') {
      const { ApiError } = await import('@/lib/api/error');
      throw ApiError.forbidden('Sucursal ajena');
    }
  }),
}));
vi.mock('@/lib/services/workflow-assignment-service', () => ({ WorkflowAssignmentService: {
  getUserAssignments: state.list, getAssignmentStats: state.stats, getBranchAssignmentStats: state.branchStats,
  getAssignmentById: vi.fn(async () => state.current), updateAssignmentStatus: state.update,
  countUserAssignments: state.count,
} }));
import { GET as list } from '@/app/api/workflows/assignments/route';
import { GET as stats } from '@/app/api/workflows/assignments/stats/route';
import { PATCH } from '@/app/api/workflows/assignments/[id]/status/route';

const request = (query = '') => new NextRequest(`http://localhost/api/workflows/assignments${query}`);
beforeEach(() => {
  vi.clearAllMocks(); state.signedIn = true;
  state.joins = [];
  state.actor = { userId: 'pedro', role: 'EMPLEADO', companyId: 'company-a', branchId: 'condesa' };
  state.target = { companyId: 'company-a', branchId: 'condesa' };
  state.current = { assignment: { id: 'a', assignedTo: 'pedro' }, instance: { id: 'i', branchId: 'condesa', assigneeId: 'pedro', status: 'PENDING' } };
});
describe('alcance de lecturas de asignaciones', () => {
  it.each([list, stats])('rechaza otro usuario antes de consultar asignaciones', async (handler) => {
    expect((await handler(request('?userId=luisa'))).status).toBe(403);
    expect(state.list).not.toHaveBeenCalled(); expect(state.stats).not.toHaveBeenCalled();
  });
  it('impide que un empleado agregue su sucursal o una ajena', async () => {
    for (const branch of ['condesa', 'polanco']) expect((await stats(request(`?branchId=${branch}`))).status).toBe(403);
    expect(state.branchStats).not.toHaveBeenCalled();
  });
  it.each(['GERENTE', 'SUPERVISOR', 'READONLY'])('acota %s a su sucursal', async (role) => {
    state.actor.role = role; state.target!.branchId = 'polanco';
    expect((await list(request('?userId=luisa'))).status).toBe(403);
    expect((await stats(request('?branchId=polanco'))).status).toBe(403);
  });
  it.each(['ADMIN', 'SUPER_ADMIN', 'OWNER'])('rechaza usuarios de otra empresa incluso para %s', async (role) => {
    state.actor.role = role; state.target!.companyId = 'company-b';
    expect((await list(request('?userId=foreign'))).status).toBe(403);
    expect(state.list).not.toHaveBeenCalled();
  });
  it('rechaza sucursal ajena aunque el rol tenga alcance de empresa', async () => {
    state.actor.role = 'ADMIN';
    expect((await stats(request('?branchId=foreign'))).status).toBe(403);
  });
  it.each(['GERENTE', 'SUPERVISOR', 'EMPLEADO', 'READONLY'])('falla cerrado sin sucursal para %s', async (role) => {
    state.actor.role = role; state.actor.branchId = null;
    expect((await list(request())).status).toBe(403);
  });
  it('permite lo propio y pasa el actor al servicio', async () => {
    expect((await list(request())).status).toBe(200);
    expect(state.list).toHaveBeenCalledWith('pedro', expect.any(Object), state.actor, { page: 1, pageSize: 25 });
  });
  it('permite a dirección consultar un usuario de su empresa', async () => {
    state.actor.role = 'ADMIN'; state.target!.branchId = 'polanco';
    expect((await stats(request('?userId=luisa'))).status).toBe(200);
    expect(state.stats).toHaveBeenCalledWith('luisa', state.actor);
  });
  it('rechaza filtros contradictorios en vez de ignorar userId', async () => {
    state.actor.role = 'ADMIN'; state.target!.branchId = 'polanco';
    expect((await stats(request('?userId=luisa&branchId=condesa'))).status).toBe(403);
  });
  it('exige sesión', async () => {
    state.signedIn = false;
    expect((await list(request())).status).toBe(401);
    expect((await stats(request())).status).toBe(401);
  });
  it('página y conteo comparten filtros y actor', async () => {
    const response = await list(request('?page=2&status=COMPLETED'));
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Total-Count')).toBe('405');
    expect(state.list).toHaveBeenCalledWith('pedro', expect.objectContaining({ status: 'COMPLETED' }), state.actor, { page: 2, pageSize: 25 });
    expect(state.count).toHaveBeenCalledWith('pedro', expect.objectContaining({ status: 'COMPLETED' }), state.actor);
  });
  it.each(['0', '-1', '1.5', 'NaN'])('rechaza página inválida %s antes del listado', async (page) => {
    expect((await list(request(`?page=${page}`))).status).toBe(400);
    expect(state.list).not.toHaveBeenCalled();
  });
  it('incluye empresa, sucursal y titular en la consulta SQL del servicio', async () => {
    const { WorkflowAssignmentService: service } = await vi.importActual<typeof import('@/lib/services/workflow-assignment-service')>('@/lib/services/workflow-assignment-service');
    await service.getUserAssignments('luisa', undefined, { ...state.actor, role: 'EMPLEADO' });
    const query = new PgDialect().sqlToQuery(state.predicate!);
    expect(query.sql).toContain('"branches"."company_id"');
    expect(query.sql).toContain('"workflow_instances"."branch_id"');
    expect(query.params).toEqual(expect.arrayContaining(['company-a', 'condesa', 'pedro', 'luisa']));
    const joins = state.joins.map(condition => new PgDialect().sqlToQuery(condition).sql).join(' ');
    expect(joins).toContain('"workflow_templates"."company_id" = "branches"."company_id"');
  });
});

const patch = (status = 'STARTED') => PATCH(new NextRequest('http://localhost/api/workflows/assignments/a/status', {
  method: 'PATCH', body: JSON.stringify({ status }), headers: { 'Content-Type': 'application/json' },
}), { params: Promise.resolve({ id: 'a' }) });
describe('escritura de asignaciones', () => {
  it('rechaza modificar una tarea ajena aunque el ID sea válido', async () => {
    state.current.assignment.assignedTo = 'luisa'; state.current.instance.assigneeId = 'luisa';
    expect((await patch()).status).toBe(403);
    expect(state.update).not.toHaveBeenCalled();
  });
  it('no puede completar una asignación cuya ejecución sigue pendiente', async () => {
    expect((await patch('COMPLETED')).status).toBe(409);
    expect(state.update).not.toHaveBeenCalled();
  });
  it('READONLY no puede escribir por URL directa', async () => {
    state.actor.role = 'READONLY';
    expect((await patch()).status).toBe(403);
    expect(state.update).not.toHaveBeenCalled();
  });
  it('inicia trabajo propio autorizado', async () => {
    expect((await patch()).status).toBe(200);
    expect(state.update).toHaveBeenCalledWith('a', 'STARTED');
  });
});
