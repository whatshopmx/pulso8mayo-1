import { beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '@/lib/db';
import {
  branches,
  inventoryBatches,
  inventoryItems,
  inventoryMovements,
  inventoryTransferAllocations,
  inventoryTransferItems,
  inventoryTransfers,
} from '@/lib/db/schema';
import { getSession } from '@/lib/auth';
import { GET as getTransferRoute, PATCH as patchTransferRoute } from '@/app/api/inventory/transfers/[id]/route';
import { crearSimulador, type DbSimulado } from '../../fixtures/db-simulado';
import { EMPRESA_A, EMPRESA_B, SUCURSAL_A_1, SUCURSAL_A_2, SUCURSAL_B_1 } from '../../fixtures/tenant-isolation';

/**
 * QSR-10 — autorización del dueño corporativo y de los extremos de sucursal.
 *
 * P1-03: `PATCH` exigía `branchId` antes de evaluar permisos, así que un OWNER
 * corporativo sin sucursal recibía 401 al operar una transferencia de su propia
 * empresa. P1-04: `GET` comprobaba la empresa pero no el alcance, y un GERENTE
 * que conocía el UUID leía transferencias de las que su sucursal no era extremo.
 *
 * Aquí se recorre la matriz completa de roles sobre la ruta real: permiso de
 * lectura/escritura, lado que ejecuta cada acción y pertenencia a la empresa.
 */

vi.mock('@/lib/db', () => ({
  db: { select: vi.fn(), insert: vi.fn(), update: vi.fn(), transaction: vi.fn() },
}));
vi.mock('@/lib/auth', () => ({ getSession: vi.fn() }));

const TABLAS: Array<[string, unknown]> = [
  ['branches', branches],
  ['inventoryItems', inventoryItems],
  ['inventoryTransfers', inventoryTransfers],
  ['inventoryTransferItems', inventoryTransferItems],
  ['inventoryBatches', inventoryBatches],
  ['inventoryMovements', inventoryMovements],
  ['inventoryTransferAllocations', inventoryTransferAllocations],
];

const ARTICULO = 'aaaaaaaa-0000-4000-8000-000000000001';
const LOTE = 'aaaaaaaa-0000-4000-8000-000000000101';
const TRANSFERENCIA = 'cccccccc-0000-4000-8000-000000000001';
/** Tercera sucursal de A: existe, pero no es extremo de la transferencia. */
const SUCURSAL_A_3 = 'a1000001-0000-4000-8000-000000000003';

const sesion = (usuario: Record<string, unknown>) =>
  vi.mocked(getSession).mockResolvedValue({ user: usuario } as never);

function simular(filas: Record<string, unknown[]> = {}, lotes: Record<string, number> = {}): DbSimulado {
  return crearSimulador(db, TABLAS, {
    branches: [
      { id: SUCURSAL_A_1, companyId: EMPRESA_A },
      { id: SUCURSAL_A_2, companyId: EMPRESA_A },
      { id: SUCURSAL_A_3, companyId: EMPRESA_A },
    ],
    inventoryItems: [{ id: ARTICULO, companyId: EMPRESA_A, name: 'Pollo' }],
    inventoryTransfers: [{
      id: TRANSFERENCIA,
      transferNumber: 'TRF-QSR-10',
      fromBranchId: SUCURSAL_A_1,
      toBranchId: SUCURSAL_A_2,
      status: 'PENDING',
    }],
    inventoryTransferItems: [{
      id: 'linea-1',
      transferId: TRANSFERENCIA,
      itemId: ARTICULO,
      requestedQuantity: 5,
      approvedQuantity: null,
      shippedQuantity: null,
      receivedQuantity: null,
    }],
    inventoryBatches: [{ id: LOTE, branchId: SUCURSAL_A_1, currentQuantity: '20' }],
    inventoryMovements: [],
    inventoryTransferAllocations: [],
    ...filas,
  }, { lotes });
}

const patch = (cuerpo: Record<string, unknown>) =>
  patchTransferRoute(
    new Request('http://localhost', {
      method: 'PATCH',
      body: JSON.stringify(cuerpo),
      headers: { 'content-type': 'application/json' },
    }) as never,
    { params: Promise.resolve({ id: TRANSFERENCIA }) },
  );

const detalle = () =>
  getTransferRoute(new Request('http://localhost') as never, {
    params: Promise.resolve({ id: TRANSFERENCIA }),
  });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('QSR-10: el dueño corporativo opera sin sucursal asignada (P1-03)', () => {
  it('OWNER sin branchId aprueba una transferencia de su empresa', async () => {
    const estado = simular();
    sesion({ id: 'owner-a', role: 'OWNER', companyId: EMPRESA_A, branchId: null });

    const res = await patch({ action: 'approve' });

    expect(res.status).toBe(200);
    expect(estado.escrituras.some(e => e.tabla === 'inventoryTransfers' && e.valores.status === 'APPROVED')).toBe(true);
  });

  it('OWNER sin branchId lee el detalle de una transferencia propia', async () => {
    simular();
    sesion({ id: 'owner-a', role: 'OWNER', companyId: EMPRESA_A, branchId: null });

    const res = await detalle();

    expect(res.status).toBe(200);
    expect((await res.json()).transfer.transferNumber).toBe('TRF-QSR-10');
  });

  it('OWNER con un UUID de otra empresa recibe 404 y no hay escrituras', async () => {
    const estado = simular({
      branches: [{ id: SUCURSAL_B_1, companyId: EMPRESA_B }],
      inventoryTransfers: [{
        id: TRANSFERENCIA, transferNumber: 'TRF-AJENA', fromBranchId: SUCURSAL_B_1,
        toBranchId: SUCURSAL_B_1, status: 'PENDING',
      }],
      inventoryTransferItems: [],
    });
    sesion({ id: 'owner-a', role: 'OWNER', companyId: EMPRESA_A, branchId: null });

    const res = await patch({ action: 'approve' });

    expect(res.status).toBe(404);
    expect(estado.escrituras).toHaveLength(0);
  });
});

describe('QSR-10: matriz de roles sobre la acción de aprobar (destino A₂)', () => {
  const casos: Array<[string, string | null, number]> = [
    ['SUPER_ADMIN', null, 200],
    ['OWNER', null, 200],
    ['ADMIN', null, 200],
    ['GERENTE', SUCURSAL_A_2, 200],
    ['SUPERVISOR', SUCURSAL_A_2, 200],
    ['EMPLEADO', SUCURSAL_A_2, 403],
    ['READONLY', SUCURSAL_A_2, 403],
  ];

  it.each(casos)('%s con sucursal %s responde %s', async (role, branchId, esperado) => {
    simular();
    sesion({ id: `user-${role.toLowerCase()}`, role, companyId: EMPRESA_A, branchId });

    const res = await patch({ action: 'approve' });

    expect(res.status).toBe(esperado);
  });
});

describe('QSR-10: sólo los extremos de la transferencia', () => {
  it('el gerente del origen no aprueba: la acción es del destino', async () => {
    const estado = simular();
    sesion({ id: 'gerente-a1', role: 'GERENTE', companyId: EMPRESA_A, branchId: SUCURSAL_A_1 });

    const res = await patch({ action: 'approve' });

    expect(res.status).toBe(403);
    expect(estado.escrituras).toHaveLength(0);
  });

  it('el gerente del origen sí envía: la acción es suya', async () => {
    simular({
      inventoryTransfers: [{
        id: TRANSFERENCIA, transferNumber: 'TRF-QSR-10', fromBranchId: SUCURSAL_A_1,
        toBranchId: SUCURSAL_A_2, status: 'APPROVED',
      }],
      inventoryTransferItems: [{
        id: 'linea-1', transferId: TRANSFERENCIA, itemId: ARTICULO, batchId: LOTE,
        requestedQuantity: 5, approvedQuantity: 5, shippedQuantity: null, receivedQuantity: null,
      }],
    }, { [LOTE]: 20 });
    sesion({ id: 'gerente-a1', role: 'GERENTE', companyId: EMPRESA_A, branchId: SUCURSAL_A_1 });
    // La capacidad está contenida por defecto (QSR-04); aquí se habilita para
    // observar la autorización por lado, no la contención.
    vi.stubEnv('PULSO_INVENTORY_TRANSFER_TRACEABILITY', '1');

    const res = await patch({ action: 'ship' });
    vi.unstubAllEnvs();

    // La autorización ya pasó (no es 401/403): el rechazo es del inventario,
    // porque el simulador no ejecuta el allocator con locks. El recorrido de
    // envío real se cubre en transfer-fefo-db.test.ts con SQL y en
    // transfer-traceability.test.ts con la tabla real de asignaciones.
    expect([401, 403]).not.toContain(res.status);
    expect(res.status).toBe(409);
  });

  it('un gerente de otra sucursal de la misma empresa no lee el detalle', async () => {
    simular();
    sesion({ id: 'gerente-a3', role: 'GERENTE', companyId: EMPRESA_A, branchId: SUCURSAL_A_3 });

    const res = await detalle();

    // 404 y no 403: no se confirma que la transferencia exista.
    expect(res.status).toBe(404);
  });

  it('el gerente del destino y el del origen leen el detalle', async () => {
    for (const branchId of [SUCURSAL_A_1, SUCURSAL_A_2]) {
      simular();
      sesion({ id: 'gerente', role: 'GERENTE', companyId: EMPRESA_A, branchId });
      expect((await detalle()).status).toBe(200);
    }
  });

  it('EMPLEADO y READONLY leen el detalle de su extremo', async () => {
    for (const role of ['EMPLEADO', 'READONLY']) {
      simular();
      sesion({ id: role.toLowerCase(), role, companyId: EMPRESA_A, branchId: SUCURSAL_A_2 });
      expect((await detalle()).status).toBe(200);
    }
  });

  it('quien no es extremo tampoco lee con rol de lectura', async () => {
    simular();
    sesion({ id: 'readonly-a3', role: 'READONLY', companyId: EMPRESA_A, branchId: SUCURSAL_A_3 });
    expect((await detalle()).status).toBe(404);
  });
});
