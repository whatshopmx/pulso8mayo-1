import { describe, expect, it } from 'vitest';
import { line, type BranchPnL } from '@/lib/services/pnl-types';
import { pnlConfidence } from '@/lib/services/pnl-confidence';

function branch(): BranchPnL {
  const measured = () => line(0, 10000, 'MEASURED', 100, 'Cero documentado');
  return { branchId: 'a', branchName: 'A', sales: measured(), foodCost: measured(), waste: measured(),
    labor: measured(), operatingExpenses: measured(), pettyCash: measured(), commissions: measured(),
    operatingProfit: measured(), weakestLine: 'MEASURED' };
}

describe('confianza consolidada del P&L', () => {
  it('cero medido con todos los insumos no significa ausencia', () => {
    expect(pnlConfidence([branch()])).toMatchObject({ approximate: false, source: 'MEASURED', minimumCoverage: 100 });
  });
  it.each(['DERIVED', 'ESTIMATED', 'NO_DATA'] as const)('propaga %s de una sucursal al grupo', source => {
    const b = branch(); b.labor.source = source;
    expect(pnlConfidence([branch(), b])).toMatchObject({ approximate: true, source });
  });
  it('usa la cobertura mínima declarada, no un promedio de porcentajes sin denominadores', () => {
    const b = branch(); b.foodCost.coveragePercent = 25;
    expect(pnlConfidence([branch(), b])).toMatchObject({ approximate: true, minimumCoverage: 25 });
  });
  it('sin sucursales o sin renglones históricos opcionales no afirma completitud', () => {
    expect(pnlConfidence([]).approximate).toBe(true);
    const b = branch(); delete b.commissions;
    expect(pnlConfidence([b])).toMatchObject({ approximate: true, source: 'NO_DATA' });
  });
});
