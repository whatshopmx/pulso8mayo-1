import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockWithCompanyContext,
  mockGetItem,
  mockEnsureOpenPeriod,
  mockCreateReceivingBatch,
  mockUpdateItem,
  mockConvertUnit,
  mockLogInventoryAction,
  mockRecordReceivedQuantity,
  mockCheckPriceIncrease,
  mockIsAccountingPostingEnabled,
  mockReconcileShortfalls,
  mockDb,
} = vi.hoisted(() => ({
  mockWithCompanyContext: vi.fn(),
  mockGetItem: vi.fn(),
  mockEnsureOpenPeriod: vi.fn(),
  mockCreateReceivingBatch: vi.fn(),
  mockUpdateItem: vi.fn(),
  mockConvertUnit: vi.fn(),
  mockLogInventoryAction: vi.fn(),
  mockRecordReceivedQuantity: vi.fn(),
  mockCheckPriceIncrease: vi.fn(),
  mockIsAccountingPostingEnabled: vi.fn(),
  mockReconcileShortfalls: vi.fn(),
  mockDb: {
    select: vi.fn(),
    insert: vi.fn(),
  },
}));

vi.mock('@/lib/db', () => ({ db: mockDb }));
vi.mock('@/lib/db/tenant-context', () => ({ withCompanyContext: mockWithCompanyContext }));
vi.mock('@/lib/services/inventory-service', () => ({
  InventoryService: {
    getItem: mockGetItem,
    ensureOpenPeriod: mockEnsureOpenPeriod,
    createReceivingBatch: mockCreateReceivingBatch,
    updateItem: mockUpdateItem,
  },
}));
vi.mock('@/lib/services/unit-conversion-service', () => ({
  UnitConversionService: { convert: mockConvertUnit },
}));
vi.mock('@/lib/services/audit-service', () => ({
  AuditService: { logInventoryAction: mockLogInventoryAction },
}));
vi.mock('@/lib/services/purchase-order-service', () => ({
  PurchaseOrderService: { recordReceivedQuantity: mockRecordReceivedQuantity },
}));
vi.mock('@/lib/services/stock-alert-service', () => ({
  StockAlertService: { checkPriceIncrease: mockCheckPriceIncrease },
}));
vi.mock('@/lib/services/accounting/expense-adapter', () => ({
  isAccountingPostingEnabled: mockIsAccountingPostingEnabled,
}));
vi.mock('@/lib/services/sale-shortfall-service', () => ({
  reconcileShortfallsForReceivedBatch: mockReconcileShortfalls,
}));

import { processReceiving } from '@/lib/services/receiving-service';
import { isApiError } from '@/lib/api/error';

describe('G-REC-TEMP & G-REC-VAL — Receiving temperature policy, exceptions & unit/value conservation', () => {
  const companyA = '11111111-1111-4111-8111-111111111111';
  const companyB = '22222222-2222-4222-8222-222222222222';
  const branchA = '33333333-3333-4333-8333-333333333333';
  const itemCold = '44444444-4444-4444-8444-444444444444';
  const itemDry = '55555555-5555-4555-8555-555555555555';

  let insertedReportItems: Record<string, unknown>[];

  beforeEach(() => {
    vi.clearAllMocks();
    insertedReportItems = [];
    mockIsAccountingPostingEnabled.mockReturnValue(false);
    mockEnsureOpenPeriod.mockResolvedValue(undefined);
    mockLogInventoryAction.mockResolvedValue(undefined);
    mockUpdateItem.mockResolvedValue(undefined);
    mockCheckPriceIncrease.mockResolvedValue(undefined);
    mockReconcileShortfalls.mockResolvedValue({ reconciledQuantity: 0 });
    mockCreateReceivingBatch.mockImplementation(async (batchInput) => ({
      batch: { id: 'batch-1', lotNumber: batchInput.lotNumber, expirationDate: null },
      movement: { id: 'mov-1' },
    }));

    const tx = {
      insert: vi.fn().mockImplementation(() => ({
        values: vi.fn().mockImplementation((vals: Record<string, unknown>) => {
          if ('receivingReportId' in vals) {
            insertedReportItems.push(vals);
          }
          return {
            returning: vi.fn().mockResolvedValue([
              {
                id: 'rep-1',
                branchId: branchA,
                receivedAt: new Date('2026-12-24T12:00:00Z'),
                receivedBy: 'user-1',
                supplierId: null,
                purchaseOrderId: null,
                invoiceNumber: null,
                notes: null,
              },
            ]),
          };
        }),
      })),
    };
    mockWithCompanyContext.mockImplementation(async (_ctx, fn) => fn(tx));
    mockDb.insert.mockReturnValue({ values: vi.fn().mockResolvedValue(undefined) });
  });

  it('G-REC-TEMP: rejects missing temperature on REFRIGERATED as ApiError 400 and unauthorized exception as ApiError 403', async () => {
    mockGetItem.mockResolvedValue({
      id: itemCold,
      companyId: companyA,
      name: 'Leche Fresca',
      unit: 'L',
      storageType: 'REFRIGERATED',
      lastCost: 2500,
    });

    // Missing temperature -> ApiError 400 without touching DB
    let caughtMissing: unknown;
    try {
      await processReceiving(
        { user: { id: 'mgr-1', companyId: companyA }, branchId: branchA, role: 'GERENTE' },
        { items: [{ itemId: itemCold, quantity: 5 }] }
      );
    } catch (e) {
      caughtMissing = e;
    }
    expect(isApiError(caughtMissing)).toBe(true);
    expect((caughtMissing as { statusCode: number }).statusCode).toBe(400);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();

    // Unauthorized exception (READONLY) -> ApiError 403 without touching DB
    let caughtUnauth: unknown;
    try {
      await processReceiving(
        { user: { id: 'ro-1', companyId: companyA }, branchId: branchA, role: 'READONLY' },
        {
          items: [
            {
              itemId: itemCold,
              quantity: 5,
              temperatureExceptionReason: 'Termómetro en calibración aprobada',
            },
          ],
        }
      );
    } catch (e) {
      caughtUnauth = e;
    }
    expect(isApiError(caughtUnauth)).toBe(true);
    expect((caughtUnauth as { statusCode: number }).statusCode).toBe(403);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();
  });

  it('G-REC-TEMP: rejects foreign-tenant itemId as ApiError 404 and records authorizer on valid exception', async () => {
    // Foreign company item -> ApiError 404
    mockGetItem.mockResolvedValueOnce({
      id: itemCold,
      companyId: companyB,
      name: 'Item Ajeno',
      unit: 'KG',
      storageType: 'DRY',
    });

    let caughtForeign: unknown;
    try {
      await processReceiving(
        { user: { id: 'mgr-1', companyId: companyA }, branchId: branchA, role: 'GERENTE' },
        { items: [{ itemId: itemCold, quantity: 2 }] }
      );
    } catch (e) {
      caughtForeign = e;
    }
    expect(isApiError(caughtForeign)).toBe(true);
    expect((caughtForeign as { statusCode: number }).statusCode).toBe(404);
    expect(mockWithCompanyContext).not.toHaveBeenCalled();

    // Authorized exception records temperatureExceptionAuthorizedBy
    mockGetItem.mockResolvedValueOnce({
      id: itemCold,
      companyId: companyA,
      name: 'Pollo Congelado',
      unit: 'KG',
      storageType: 'FROZEN',
      lastCost: 9000,
    });

    await processReceiving(
      { user: { id: 'mgr-1', companyId: companyA }, branchId: branchA, role: 'GERENTE' },
      {
        items: [
          {
            itemId: itemCold,
            quantity: 10,
            temperatureExceptionReason: 'Termómetro infrarrojo en reemplazo urgente',
          },
        ],
      }
    );

    expect(mockCreateReceivingBatch).toHaveBeenCalledTimes(1);
    const batchArg = mockCreateReceivingBatch.mock.calls[0][0];
    expect(batchArg.supplierBatchInfo).toMatchObject({
      temperatureReadingMissing: true,
      temperatureExceptionReason: 'Termómetro infrarrojo en reemplazo urgente',
      temperatureExceptionAuthorizedBy: 'mgr-1',
    });
  });

  it('G-REC-VAL: preserves original unit/qty/cost metadata and exact totalCents without rounding drift', async () => {
    mockGetItem.mockResolvedValue({
      id: itemDry,
      companyId: companyA,
      name: 'Harina',
      unit: 'KG',
      storageType: 'DRY',
      lastCost: 2000,
    });

    // 3 cajas × 3 kg = 9 kg, @ $10.00/caja (1000 cents/caja) -> total must be EXACTLY 3000 cents (not 9 * 333 = 2997)
    mockConvertUnit.mockResolvedValueOnce(9);

    await processReceiving(
      { user: { id: 'mgr-1', companyId: companyA }, branchId: branchA, role: 'GERENTE' },
      {
        items: [
          {
            itemId: itemDry,
            quantity: 3,
            unit: 'CAJA',
            unitCost: 10, // $10.00 / CAJA
          },
        ],
      }
    );

    const batchArg = mockCreateReceivingBatch.mock.calls[0][0];
    expect(batchArg.initialQuantity).toBe('9');
    expect(batchArg.unitCost).toBe(333);
    expect(batchArg.supplierBatchInfo).toMatchObject({
      originalQuantity: 3,
      originalUnit: 'CAJA',
      originalUnitCostCents: 1000,
      conversionFactor: 3,
    });
    expect(insertedReportItems).toHaveLength(1);
    expect(insertedReportItems[0].lineTotal).toBe(3000);
  });

  it('G-REC-VAL: rejects missing unit conversion as ApiError 400 (not 500)', async () => {
    mockGetItem.mockResolvedValue({
      id: itemDry,
      companyId: companyA,
      name: 'Harina',
      unit: 'KG',
      storageType: 'DRY',
    });
    mockConvertUnit.mockResolvedValueOnce(null);

    let caughtMissingConv: unknown;
    try {
      await processReceiving(
        { user: { id: 'mgr-1', companyId: companyA }, branchId: branchA, role: 'GERENTE' },
        {
          items: [
            {
              itemId: itemDry,
              quantity: 2,
              unit: 'BOTELLA',
              unitCost: 50,
            },
          ],
        }
      );
    } catch (e) {
      caughtMissingConv = e;
    }
    expect(isApiError(caughtMissingConv)).toBe(true);
    expect((caughtMissingConv as { statusCode: number }).statusCode).toBe(400);
  });
});
