import { describe, expect, it } from 'vitest';
import { line, type BranchPnL } from '@/lib/services/pnl-types';
import { netPnLView } from '@/lib/services/pnl-net-view';

function branch(): BranchPnL {
  return { branchId: 'a', branchName: 'Condesa', sales: line(11600, 10000, 'MEASURED', 100, ''),
    foodCost: line(2000, 10000, 'MEASURED', 100, ''), waste: line(0, 10000, 'MEASURED', 100, ''),
    labor: line(3000, 10000, 'MEASURED', 100, ''), operatingExpenses: line(1000, 10000, 'MEASURED', 100, ''),
    operatingProfit: line(4000, 10000, 'MEASURED', 100, ''), weakestLine: 'MEASURED',
    salesBase: { kind: 'NET_MEASURED', baseCents: 10000, grossCents: 11600, taxCents: 1600,
      cutsWithTax: 1, cutsCount: 1, note: 'IVA observado' } };
}

describe('vista neta del P&L', () => {
  it('presenta la base neta explícita y recalcula porcentajes sin mutar el snapshot', () => {
    const original = branch();
    original.foodCost.percentOfSales = 17.2;
    const view = netPnLView(original);
    expect(view.sales.cents).toBe(10000);
    expect(view.foodCost.percentOfSales).toBe(20);
    expect(view.operatingProfit.percentOfSales).toBe(40);
    expect(original.sales.cents).toBe(11600);
    expect(original.foodCost.percentOfSales).toBe(17.2);
  });
  it('usa el importe declarado para tasas mixtas y conserva su procedencia derivada', () => {
    const original = branch();
    original.salesBase = { ...original.salesBase!, kind: 'NET_DERIVED', baseCents: 10800, taxCents: 800 };
    original.operatingProfit.cents = 4800;
    const view = netPnLView(original);
    expect(view.sales.cents).toBe(10800);
    expect(view.sales.source).toBe('DERIVED');
    expect(view.weakestLine).toBe('DERIVED');
  });
  it.each(['legacy', 'GROSS_DECLARED'] as const)('no inventa venta neta ni margen para %s', kind => {
    const original = branch();
    if (kind === 'legacy') delete original.salesBase;
    else original.salesBase!.kind = kind;
    const view = netPnLView(original);
    expect(view.sales.source).toBe('NO_DATA');
    expect(view.operatingProfit.source).toBe('NO_DATA');
    expect(view.foodCost.cents).toBe(2000);
    expect(view.foodCost.percentOfSales).toBeNull();
  });
  it('ventas netas cero no generan porcentajes', () => {
    const original = branch(); original.salesBase!.baseCents = 0;
    expect(netPnLView(original).foodCost.percentOfSales).toBeNull();
  });
  it('reproduce el importe neto y margen del caso auditado de Condesa', () => {
    const original = branch();
    original.sales.cents = 47612000;
    original.salesBase = { ...original.salesBase!, baseCents: 41044828, grossCents: 47612000, taxCents: 6567172 };
    original.operatingProfit.cents = 28410837;
    const view = netPnLView(original);
    expect(view.sales.cents).toBe(41044828);
    expect(view.operatingProfit.percentOfSales).toBe(69.2);
  });
});
