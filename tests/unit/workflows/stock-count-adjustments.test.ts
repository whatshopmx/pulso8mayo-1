import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '@/lib/db';
import { branches, inventoryMovements, workflowInstances } from '@/lib/db/schema';
import { StockCountService, computeStockCountReviewFingerprint } from '@/lib/services/stock-count-service';
import { InventoryService } from '@/lib/services/inventory-service';
import { AuditService } from '@/lib/services/audit-service';

vi.mock('@/lib/db', () => ({ db: { transaction: vi.fn(), query: { workflowInstances: { findFirst: vi.fn() } } } }));
let instance: any;
let stock: Map<string, number>;
let newerMovements: Array<{ batchId: string }>;
let branchRows: Array<{ companyId: string }>;
let tx: any;
const lotResults = () => [
  { itemId: 'pollo', batchId: 'a', systemQuantity: 2, physicalQuantity: 1, variance: -1 },
  { itemId: 'pollo', batchId: 'b', systemQuantity: 3, physicalQuantity: 4, variance: 1 },
];
beforeEach(() => {
  vi.restoreAllMocks();
  stock = new Map([['a', 2], ['b', 3]]);
  newerMovements = [];
  branchRows = [{ companyId: 'c' }];
  instance = { id: 'instance', branchId: 'branch', assigneeId: 'contador', status: 'COMPLETED', data: {
    stockCountGrid: true, adjustmentsStatus: 'PENDING', countVersion: 1, completedBy: 'contador',
    reviewFingerprint: computeStockCountReviewFingerprint(lotResults()), lotResults: lotResults(),
  } };
  tx = {
    select: () => ({ from: (table: unknown) => ({ where: () => ({
      for: async () =>
        table === workflowInstances ? [instance] : [...stock].map(([id, currentQuantity]) => ({ id, itemId: 'pollo', branchId: 'branch', status: 'AVAILABLE', currentQuantity })),
      limit: async () => (table === inventoryMovements ? newerMovements : table === branches ? branchRows : []),
    }) }) }),
    update: () => ({ set: (saved: any) => ({ where: async () => { instance.data = saved.data; } }) }),
    execute: async () => ({ rows: [] }),
  };
  vi.mocked(db.query.workflowInstances.findFirst).mockImplementation(async () => instance);
  vi.mocked(db.transaction).mockImplementation(async (work: any) => work(tx));
  vi.spyOn(AuditService, 'logCriticalInventoryAction').mockResolvedValue(undefined as never);
  vi.spyOn(InventoryService, 'recordMovement').mockImplementation(async (movement) => {
    stock.set(movement.batchId!, stock.get(movement.batchId!)! + movement.quantityChange);
    return {} as never;
  });
});

describe('aprobar ajustes del conteo por lote (INV-03)', () => {
  it('aplica cada diferencia al lote contado una sola vez y registra versión revisada', async () => {
    const first = await StockCountService.applyStockCountAdjustments('instance', 'gerente');
    expect(first).toMatchObject({ applied: 2, alreadyApplied: false, reviewedVersion: 1 });
    expect([...stock]).toEqual([['a', 1], ['b', 4]]);
    expect(instance.data).toMatchObject({ adjustmentsStatus: 'APPLIED', reviewedVersion: 1, adjustmentsAppliedBy: 'gerente' });
    const second = await StockCountService.applyStockCountAdjustments('instance', 'gerente');
    expect(second).toMatchObject({ applied: 0, alreadyApplied: true });
    expect([...stock]).toEqual([['a', 1], ['b', 4]]);
  });
  it('rechaza la aprobación si un lote contado ya no está disponible', async () => {
    stock.delete('b');
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente')).rejects.toMatchObject({ statusCode: 409 });
    expect(instance.data.adjustmentsStatus).toBe('PENDING');
  });
  it('exige actores distintos: quien contó no puede aprobar (403)', async () => {
    await expect(StockCountService.applyStockCountAdjustments('instance', 'contador')).rejects.toMatchObject({ statusCode: 403 });
    expect([...stock]).toEqual([['a', 2], ['b', 3]]);
    expect(instance.data.adjustmentsStatus).toBe('PENDING');
  });
  it('rechaza versión o huella revisada desactualizada (409) sin mover stock', async () => {
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente', { expectedVersion: 2 }))
      .rejects.toMatchObject({ statusCode: 409 });
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente', { expectedFingerprint: 'otra' }))
      .rejects.toMatchObject({ statusCode: 409 });
    expect([...stock]).toEqual([['a', 2], ['b', 3]]);
    const ok = await StockCountService.applyStockCountAdjustments('instance', 'gerente', {
      expectedVersion: 1, expectedFingerprint: instance.data.reviewFingerprint,
    });
    expect(ok.applied).toBe(2);
  });
  it('conteo obsoleto no pisa saldo nuevo: saldo cambiado o movimientos posteriores (409)', async () => {
    stock.set('a', 5);
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente')).rejects.toMatchObject({ statusCode: 409 });
    expect(stock.get('a')).toBe(5);
    stock.set('a', 2);
    instance.startedAt = new Date('2026-11-27T10:00:00Z');
    newerMovements = [{ batchId: 'a' }];
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente')).rejects.toMatchObject({ statusCode: 409 });
    expect([...stock]).toEqual([['a', 2], ['b', 3]]);
    expect(instance.data.adjustmentsStatus).toBe('PENDING');
  });
  it('lote heredado H01 sin corregir exige protocolo REC-03B antes del ajuste (409)', async () => {
    tx.execute = vi.fn()
      .mockResolvedValueOnce({ rows: [{ id: 'a', branch_company_id: 'c', item_company_id: 'c', item_unit: 'KG' }] })
      .mockResolvedValueOnce({ rows: [{
        batch_id: 'a', branch_id: 'branch', item_id: 'pollo', item_unit: 'KG', status: 'AVAILABLE',
        created_at: '2026-09-01T12:00:00Z', initial_quantity: '1', current_quantity: '2',
        branch_company_id: 'c', item_company_id: 'c', ledger: '1', receiving_qty: '1', receiving_count: 1,
        later_count: 0, marker_count: 0, report_ref: 'r', report_id: 'r', report_branch_id: 'branch',
        report_company_id: 'c', report_line_quantities: [1],
      }] });
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente')).rejects.toThrow(/corrección histórica/);
    expect([...stock]).toEqual([['a', 2], ['b', 3]]);
  });
  it('audita en la misma transacción con versión, huella, contador y aprobador (AUD-02)', async () => {
    await StockCountService.applyStockCountAdjustments('instance', 'gerente', { reason: 'Verificado en piso' });
    expect(AuditService.logCriticalInventoryAction).toHaveBeenCalledTimes(1);
    const [entry, executor] = vi.mocked(AuditService.logCriticalInventoryAction).mock.calls[0];
    expect(executor).toBe(tx);
    expect(entry).toMatchObject({
      companyId: 'c', entityType: 'ADJUSTMENT', entityId: 'instance', performedBy: 'gerente', reason: 'Verificado en piso',
      metadata: { source: 'INV-03_STOCK_COUNT', countVersion: 1, countedBy: 'contador', approvedBy: 'gerente',
        reviewFingerprint: instance.data.reviewFingerprint },
    });
  });
  it('sin empresa resoluble no aplica ajustes ni marca APPLIED (auditoría obligatoria)', async () => {
    branchRows = [];
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente')).rejects.toMatchObject({ statusCode: 409 });
    expect(instance.data.adjustmentsStatus).toBe('PENDING');
  });
});

describe('aprobar ajustes del conteo por producto (INV-03, flujo legado)', () => {
  beforeEach(() => {
    instance = { id: 'instance', branchId: 'branch', assigneeId: 'contador', status: 'COMPLETED', data: {
      adjustmentsStatus: 'PENDING', countVersion: 1, completedBy: 'contador', reviewFingerprint: 'sha',
      results: [{ itemId: 'pollo', systemQuantity: 5, physicalQuantity: 4, variance: -1 }],
    } };
    vi.spyOn(InventoryService, 'recordAdjustment').mockResolvedValue({} as never);
  });
  it('aplica una vez, con el executor de la transacción, y es idempotente', async () => {
    const first = await StockCountService.applyStockCountAdjustments('instance', 'gerente');
    expect(first).toMatchObject({ applied: 1, alreadyApplied: false, reviewedVersion: 1 });
    expect(InventoryService.recordAdjustment).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'pollo', quantityChange: -1 }), tx);
    const second = await StockCountService.applyStockCountAdjustments('instance', 'gerente');
    expect(second).toMatchObject({ applied: 0, alreadyApplied: true });
    expect(InventoryService.recordAdjustment).toHaveBeenCalledTimes(1);
  });
  it('conteo obsoleto: saldo vivo distinto del capturado no se pisa (409)', async () => {
    stock.set('a', 7);
    await expect(StockCountService.applyStockCountAdjustments('instance', 'gerente')).rejects.toMatchObject({ statusCode: 409 });
    expect(InventoryService.recordAdjustment).not.toHaveBeenCalled();
    expect(instance.data.adjustmentsStatus).toBe('PENDING');
  });
  it('quien contó no puede aprobar (403)', async () => {
    await expect(StockCountService.applyStockCountAdjustments('instance', 'contador')).rejects.toMatchObject({ statusCode: 403 });
    expect(InventoryService.recordAdjustment).not.toHaveBeenCalled();
  });
});
