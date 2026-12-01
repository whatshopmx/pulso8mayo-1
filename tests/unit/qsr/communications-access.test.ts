import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { and, eq, sql } from 'drizzle-orm';

/**
 * QSR-16 — lectura de comunicaciones por audiencia (P1-05).
 *
 * La prueba no busca cadenas en el archivo: monta las filas reales y compara,
 * para los siete roles, la condición SQL que filtra listado/conteos con la
 * función que autoriza detalle y recibo de lectura. Si las dos políticas se
 * separan, esta suite falla.
 */

const state = vi.hoisted(() => {
  type Exec = (texto: string) => Promise<unknown>;
  return { close: async () => {}, exec: (async () => undefined) as Exec };
});
vi.mock('@/lib/db', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const client = new PGlite();
  state.close = () => client.close();
  state.exec = (texto: string) => client.exec(texto);
  return { db: drizzle(client) };
});

import { db } from '@/lib/db';
import { employeeCommunications } from '@/lib/db/schema';
import {
  canManageCommunications,
  canReadCommunication,
  communicationVisibilityCondition,
  resolveCommunicationScope,
  type CommunicationActor,
} from '@/lib/services/communication-access';

const EMPRESA = 'cccccccc-0000-4000-8000-000000000001';
const OTRA_EMPRESA = 'cccccccc-0000-4000-8000-000000000002';
const A1 = 'cccccccc-0000-4000-8000-000000000011';
const A2 = 'cccccccc-0000-4000-8000-000000000012';

const actor = (over: Partial<CommunicationActor> & Pick<CommunicationActor, 'userId' | 'role'>): CommunicationActor => ({
  companyId: EMPRESA,
  branchId: null,
  department: null,
  ...over,
});

const ADMIN = actor({ userId: 'admin', role: 'ADMIN' });
const OWNER = actor({ userId: 'owner', role: 'OWNER' });
const GERENTE_A1 = actor({ userId: 'gerente1', role: 'GERENTE', branchId: A1, department: 'OPERACIONES' });
const SUPERVISOR_A1 = actor({ userId: 'supervisor1', role: 'SUPERVISOR', branchId: A1, department: 'OPERACIONES' });
const EMPLEADO_A1 = actor({ userId: 'empleado1', role: 'EMPLEADO', branchId: A1, department: 'COCINA' });
const EMPLEADO_A2 = actor({ userId: 'empleado2', role: 'EMPLEADO', branchId: A2, department: 'SALON' });
const READONLY_A1 = actor({ userId: 'readonly1', role: 'READONLY', branchId: A1 });
const AJENO = { ...actor({ userId: 'ajeno', role: 'ADMIN' }), companyId: OTRA_EMPRESA };

const uuid = (n: number) => `cccccccc-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface Fixture {
  label: string;
  id: string;
  companyId: string;
  branchId: string | null;
  status: string;
  targetType: string;
  targetIds: string[] | null;
  targetRoles?: string[] | null;
  createdBy: string;
}

const FILAS: Fixture[] = [
  { label: 'draft-admin', id: uuid(1), companyId: EMPRESA, branchId: null, status: 'DRAFT', targetType: 'COMPANY', targetIds: null, createdBy: 'admin' },
  { label: 'company-sent', id: uuid(2), companyId: EMPRESA, branchId: null, status: 'SENT', targetType: 'COMPANY', targetIds: null, createdBy: 'admin' },
  { label: 'branch-a1', id: uuid(3), companyId: EMPRESA, branchId: A1, status: 'SENT', targetType: 'BRANCH', targetIds: [A1], createdBy: 'gerente1' },
  { label: 'branch-a2', id: uuid(4), companyId: EMPRESA, branchId: A2, status: 'SENT', targetType: 'BRANCH', targetIds: [A2], createdBy: 'admin' },
  { label: 'individual-emp1', id: uuid(5), companyId: EMPRESA, branchId: A1, status: 'SENT', targetType: 'INDIVIDUAL', targetIds: ['empleado1'], createdBy: 'admin' },
  { label: 'dept-cocina', id: uuid(6), companyId: EMPRESA, branchId: A1, status: 'SENT', targetType: 'DEPARTMENT', targetIds: ['COCINA'], createdBy: 'admin' },
  { label: 'solo-admin', id: uuid(7), companyId: EMPRESA, branchId: null, status: 'SENT', targetType: 'COMPANY', targetIds: null, targetRoles: ['ADMIN'], createdBy: 'admin' },
  { label: 'draft-gerente', id: uuid(8), companyId: EMPRESA, branchId: null, status: 'DRAFT', targetType: 'COMPANY', targetIds: null, createdBy: 'gerente1' },
  { label: 'audiencia-invalida', id: uuid(9), companyId: EMPRESA, branchId: null, status: 'SENT', targetType: 'SEGMENT', targetIds: ['x'], createdBy: 'admin' },
  { label: 'empresa-ajena', id: uuid(10), companyId: OTRA_EMPRESA, branchId: null, status: 'SENT', targetType: 'COMPANY', targetIds: null, createdBy: 'ajeno' },
];

beforeAll(async () => {
  const config = getTableConfig(employeeCommunications);
  const columns = config.columns.map(column => {
    const type = column.getSQLType();
    const base = /^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar|date)/.test(type) ? type : 'text';
    return `"${column.name}" ${base}${column.name === 'id' ? ' DEFAULT gen_random_uuid() PRIMARY KEY' : ''}`;
  });
  await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(',')})`));
}, 60_000);

afterAll(() => state.close());

beforeEach(async () => {
  await db.execute(sql.raw(`DELETE FROM "employee_communications"`));
  await db.insert(employeeCommunications).values(FILAS.map(fila => ({
    id: fila.id,
    companyId: fila.companyId,
    branchId: fila.branchId,
    communicationType: 'ANNOUNCEMENT',
    title: fila.id,
    content: 'contenido',
    targetType: fila.targetType,
    targetIds: fila.targetIds,
    targetRoles: fila.targetRoles ?? null,
    status: fila.status,
    createdBy: fila.createdBy,
  })));
});

const roleOf = (who: CommunicationActor) => who.userId;

async function idsVisiblesPorSql(who: CommunicationActor) {
  const rows = await db.select({ id: employeeCommunications.id })
    .from(employeeCommunications)
    .where(and(eq(employeeCommunications.companyId, who.companyId), communicationVisibilityCondition(who)));
  return rows.map(row => FILAS.find(fila => fila.id === row.id)!.label).sort();
}

function idsVisiblesPorPolitica(who: CommunicationActor) {
  return FILAS.filter(fila => canReadCommunication(who, fila)).map(fila => fila.label).sort();
}

describe('QSR-16: alcance de lectura por rol', () => {
  it.each(['GERENTE', 'SUPERVISOR', 'EMPLEADO', 'READONLY'])(
    '%s de otra sucursal no lee un comunicado del mismo departamento', role => {
      const otraSucursal = actor({ userId: 'cocina-a2', role, branchId: A2, department: 'COCINA' });
      expect(canReadCommunication(otraSucursal, FILAS.find(fila => fila.label === 'dept-cocina')!)).toBe(false);
    },
  );

  it.each(['GERENTE', 'SUPERVISOR', 'EMPLEADO', 'READONLY'])(
    'el listado y conteo SQL de %s también excluyen el departamento de otra sucursal', async role => {
      const otraSucursal = actor({ userId: 'cocina-a2', role, branchId: A2, department: 'COCINA' });
      expect(await idsVisiblesPorSql(otraSucursal)).not.toContain('dept-cocina');
      const [{ total }] = await db.select({ total: sql<number>`count(*)::int` })
        .from(employeeCommunications).where(communicationVisibilityCondition(otraSucursal));
      expect(total).toBe(idsVisiblesPorPolitica(otraSucursal).length);
    },
  );

  it('sin sucursal no se accede al departamento de una sucursal concreta', async () => {
    const sinSucursal = { ...EMPLEADO_A1, branchId: null };
    expect(canReadCommunication(sinSucursal, FILAS.find(fila => fila.label === 'dept-cocina')!)).toBe(false);
    expect(await idsVisiblesPorSql(sinSucursal)).not.toContain('dept-cocina');
  });

  it('un comunicado departamental corporativo conserva acceso desde cualquier sucursal', async () => {
    const departamento = FILAS.find(fila => fila.label === 'dept-cocina')!;
    await db.update(employeeCommunications).set({ branchId: null }).where(eq(employeeCommunications.id, departamento.id));
    for (const branchId of [A1, A2, null]) {
      const destinatario = actor({ userId: 'cocina', role: 'EMPLEADO', branchId, department: 'COCINA' });
      expect(canReadCommunication(destinatario, { ...departamento, branchId: null })).toBe(true);
      expect(await idsVisiblesPorSql(destinatario)).toContain('dept-cocina');
    }
    const otroDepartamento = { ...EMPLEADO_A2, department: 'SALON' };
    expect(canReadCommunication(otroDepartamento, { ...departamento, branchId: null })).toBe(false);
    expect(await idsVisiblesPorSql(otroDepartamento)).not.toContain('dept-cocina');
  });

  it('ADMIN y OWNER leen todo lo de su empresa, incluidos borradores ajenos', async () => {
    const esperado = FILAS.filter(fila => fila.companyId === EMPRESA).map(fila => fila.label).sort();
    expect(await idsVisiblesPorSql(ADMIN)).toEqual(esperado);
    expect(await idsVisiblesPorSql(OWNER)).toEqual(esperado);
  });

  it('EMPLEADO sólo ve lo dirigido a él o a su audiencia válida', async () => {
    const esperado = ['branch-a1', 'company-sent', 'dept-cocina', 'individual-emp1'];
    expect(await idsVisiblesPorSql(EMPLEADO_A1)).toEqual(esperado);
    expect(await idsVisiblesPorSql(EMPLEADO_A2)).toEqual(['branch-a2', 'company-sent']);
  });

  it('GERENTE ve su sucursal y sus borradores, no mensajes individuales a otros', async () => {
    expect(await idsVisiblesPorSql(GERENTE_A1)).toEqual(['branch-a1', 'company-sent', 'draft-gerente']);
  });

  it('SUPERVISOR y READONLY no obtienen borradores ajenos ni mensajes individuales', async () => {
    expect(await idsVisiblesPorSql(SUPERVISOR_A1)).toEqual(['branch-a1', 'company-sent']);
    expect(await idsVisiblesPorSql(READONLY_A1)).toEqual(['branch-a1', 'company-sent']);
    expect(canReadCommunication(READONLY_A1, FILAS[0])).toBe(false);
  });

  it('nadie ve comunicaciones de otra empresa, ni siquiera un ADMIN ajeno', async () => {
    expect(await idsVisiblesPorSql(AJENO)).toEqual(['empresa-ajena']);
    expect(canReadCommunication(AJENO, FILAS[1])).toBe(false);
    expect(canReadCommunication(ADMIN, FILAS[9])).toBe(false);
  });

  it('targetRoles restringe incluso publicaciones para toda la empresa', () => {
    const soloAdmin = FILAS.find(fila => fila.label === 'solo-admin')!;
    expect(canReadCommunication(ADMIN, soloAdmin)).toBe(true);
    expect(canReadCommunication(EMPLEADO_A1, soloAdmin)).toBe(false);
    expect(canReadCommunication(GERENTE_A1, soloAdmin)).toBe(false);
  });

  it('una audiencia desconocida se deniega en lugar de abrirse', () => {
    const invalida = FILAS.find(fila => fila.label === 'audiencia-invalida')!;
    expect(canReadCommunication(ADMIN, invalida)).toBe(true);
    for (const quien of [GERENTE_A1, SUPERVISOR_A1, EMPLEADO_A1, READONLY_A1]) {
      expect(canReadCommunication(quien, invalida)).toBe(false);
    }
  });

  it('las dos implementaciones coinciden para los siete roles', async () => {
    for (const quien of [ADMIN, OWNER, GERENTE_A1, SUPERVISOR_A1, EMPLEADO_A1, EMPLEADO_A2, READONLY_A1, AJENO]) {
      expect({ rol: roleOf(quien), ids: await idsVisiblesPorSql(quien) })
        .toEqual({ rol: roleOf(quien), ids: idsVisiblesPorPolitica(quien) });
    }
  });

  it('el conteo paginado usa la misma condición que el listado', async () => {
    for (const quien of [ADMIN, GERENTE_A1, EMPLEADO_A1, READONLY_A1]) {
      const [{ total }] = await db.select({ total: sql<number>`count(*)::int` })
        .from(employeeCommunications)
        .where(and(eq(employeeCommunications.companyId, quien.companyId), communicationVisibilityCondition(quien)));
      expect(total).toBe((await idsVisiblesPorSql(quien)).length);
    }
  });

  it('un rol desconocido y la ausencia de rol caen en el mínimo privilegio', () => {
    expect(resolveCommunicationScope('DESCONOCIDO')).toBe('RECIPIENT');
    expect(resolveCommunicationScope(null)).toBe('RECIPIENT');
    expect(resolveCommunicationScope('EMPLEADO')).toBe('RECIPIENT');
    expect(resolveCommunicationScope('GERENTE')).toBe('BRANCH_MANAGER');
    expect(resolveCommunicationScope('ADMIN')).toBe('TENANT');
  });

  it('sólo los roles de mando gestionan comunicaciones', () => {
    for (const rol of ['SUPER_ADMIN', 'OWNER', 'ADMIN', 'GERENTE', 'SUPERVISOR']) {
      expect(canManageCommunications(rol)).toBe(true);
    }
    for (const rol of ['EMPLEADO', 'READONLY', 'DESCONOCIDO', null]) {
      expect(canManageCommunications(rol)).toBe(false);
    }
  });
});
