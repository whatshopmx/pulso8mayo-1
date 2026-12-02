import { noDataLine, weakestOf, type BranchPnL } from './pnl-types';

/** Without captured denominators a weighted coverage would invent precision.
 * Report the lowest declared line coverage, explicitly as a minimum. */
export function pnlConfidence(branches: BranchPnL[]) {
  const lines = branches.flatMap(branch => [branch.sales, branch.foodCost, branch.waste, branch.labor,
    branch.operatingExpenses, branch.commissions ?? noDataLine('Comisiones no disponibles'),
    branch.pettyCash ?? noDataLine('Caja chica no disponible'), branch.operatingProfit]);
  const source = lines.length ? weakestOf(...lines.map(line => line.source), ...branches.map(b => b.weakestLine)) : 'NO_DATA';
  const minimumCoverage = lines.length ? Math.min(...lines.map(line => line.source === 'NO_DATA'
    || !Number.isFinite(line.coveragePercent) ? 0 : Math.max(0, Math.min(100, line.coveragePercent)))) : 0;
  const missingLines = lines.filter(line => line.source === 'NO_DATA').length;
  const approximate = source !== 'MEASURED' || minimumCoverage < 100;
  const provenance = { MEASURED: 'importes medidos', DERIVED: 'datos derivados', ESTIMATED: 'estimaciones con tarifa',
    SECTOR_DEFAULT: 'estimaciones sectoriales', NO_DATA: 'datos ausentes' }[source];
  return { source, minimumCoverage, missingLines, approximate,
    label: !branches.length ? 'Sin datos' : missingLines > 0 ? 'Datos incompletos' : approximate ? 'Aproximado' : 'Medido',
    detail: (missingLines ? `${missingLines} renglones sin datos. ` : '')
      + `Cobertura mínima declarada por renglón: ${minimumCoverage}%. Procedencia más débil: ${provenance}.` };
}
