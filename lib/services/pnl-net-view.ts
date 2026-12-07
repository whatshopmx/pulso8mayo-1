import { noDataLine, weakestOf, type BranchPnL, type PnLLine } from './pnl-types';

/** Presentation only: frozen snapshots keep their original amounts and basis. */
export function netPnLView(branch: BranchPnL): BranchPnL {
  const base = branch.salesBase;
  const available = base && base.kind !== 'GROSS_DECLARED' && branch.sales.source !== 'NO_DATA';
  const sales = available
    ? { ...branch.sales, cents: base.baseCents, note: base.note,
        source: weakestOf(branch.sales.source, base.kind === 'NET_DERIVED' ? 'DERIVED' : 'MEASURED'),
        percentOfSales: base.baseCents > 0 ? 100 : null }
    : noDataLine('No hay una base neta documentada para este período. La venta bruta se conserva en el registro original.');
  const withPercent = (value: PnLLine): PnLLine => ({ ...value,
    percentOfSales: sales.source !== 'NO_DATA' && sales.cents > 0 && value.source !== 'NO_DATA'
      ? Number((value.cents / sales.cents * 100).toFixed(1)) : null });
  const operatingProfit = available ? withPercent(branch.operatingProfit)
    : noDataLine('No se puede presentar utilidad sobre ventas netas sin una base neta documentada.');
  return { ...branch, sales, foodCost: withPercent(branch.foodCost), waste: withPercent(branch.waste),
    labor: withPercent(branch.labor), operatingExpenses: withPercent(branch.operatingExpenses),
    ...(branch.serviceOrders ? { serviceOrders: withPercent(branch.serviceOrders) } : {}),
    ...(branch.pettyCash ? { pettyCash: withPercent(branch.pettyCash) } : {}),
    ...(branch.commissions ? { commissions: withPercent(branch.commissions) } : {}),
    operatingProfit, weakestLine: weakestOf(branch.weakestLine, sales.source, operatingProfit.source) };
}
