import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { branches } from '@/lib/db/schema';
import { DEFAULT_FINANCIAL_TARGETS } from '@/lib/services/financial-kpi-types';
import { calculateFinancialKPIs } from '@/lib/services/financial-kpi-service';

const state = vi.hoisted(() => ({
  branches: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
  food: [] as Array<{ branchId: string; source: string; foodCostCents: number; wasteCents: number; coveragePercent: number }>,
  labor: [] as Array<{ branchId: string; source: string; totalCostCents: number; coveragePercent: number }>,
  taxCuts: 6, burden: null as number | null, saleDays: 2,
  predicates: [] as SQL[],
}));
vi.mock('@/lib/db', () => ({ db: { select: () => {
  let table: unknown;
  const query = { from: (value: unknown) => { table = value; return query; }, where: (predicate: SQL) => { state.predicates.push(predicate); return query; },
    groupBy: () => Promise.resolve(state.branches.map(row => ({ branchId: row.id, days: state.saleDays }))),
    then: (resolve: (rows: unknown[]) => unknown) => Promise.resolve(table === branches ? state.branches
      : [{ totalSales: 116000, taxSum: state.taxCuts ? 16000 : 0, cutsWithTax: state.taxCuts, cutsCount: 6 }]).then(resolve) };
  return query;
} } }));
vi.mock('@/lib/services/food-cost-service', () => ({ getFoodCostByBranch: async () => state.food }));
vi.mock('@/lib/services/labor-cost-service', () => ({ getLaborCostByBranch: async () => state.labor }));
vi.mock('@/lib/services/tenant-config-service', () => ({ getFinancialTargets: async () => DEFAULT_FINANCIAL_TARGETS }));
vi.mock('@/lib/services/labor-burden', () => ({ getLaborBurden: async () => ({ totalPercent: state.burden, nota: 'Carga declarada.' }) }));
vi.mock('@/lib/services/sales-base', async original => ({
  ...await original<typeof import('@/lib/services/sales-base')>(), getVatRatePercent: async () => 16,
}));
const calculate = (branchId?: string) => calculateFinancialKPIs({ companyId: 'company-a', branchId,
  startDate: '2026-11-01', endDate: '2026-11-02' });
beforeEach(() => {
  state.branches = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]; state.taxCuts = 6; state.burden = null; state.saleDays = 2;
  state.predicates = [];
  state.food = state.branches.map(({ id }) => ({ branchId: id, source: 'CONSUMPTION', foodCostCents: 10000, wasteCents: 0, coveragePercent: 100 }));
  state.labor = state.branches.map(({ id }) => ({ branchId: id, source: 'MEASURED', totalCostCents: 5000, coveragePercent: 100 }));
});
describe('cobertura de KPI financieros', () => {
  it('conserva importes y semáforos cuando todo está medido y cubierto', async () => {
    const result = await calculate();
    expect(result.foodCost).toMatchObject({ cents: 30000, percent: 30, status: 'OK', coverage: {
      branchesExpected: 3, branchesWithData: 3, minimumPercent: 100 } });
    expect(result.healthyMarginStatus).toBe('OK');
  });
  it('la sucursal sin datos sigue en el denominador y no certifica salud', async () => {
    state.food[2] = { ...state.food[2], source: 'NO_DATA', foodCostCents: 0, coveragePercent: 0 };
    const result = await calculate();
    expect(result.foodCost).toMatchObject({ cents: 20000, percent: 20, status: null,
      coverage: { branchesExpected: 3, branchesWithData: 2, minimumPercent: 0 }, deltaPoints: null });
    expect(result.healthyMarginStatus).toBeNull();
    expect(result.weakestSource).toBe('NO_DATA');
  });
  it('detecta una sucursal ausente de ambos servicios y cobertura parcial sin promediar', async () => {
    state.food.pop(); state.labor.pop(); state.food[0].coveragePercent = 40;
    const result = await calculate();
    expect(result.foodCost.coverage).toEqual({ branchesExpected: 3, branchesWithData: 2, minimumPercent: 0 });
    state.branches.pop();
    const partial = await calculate();
    expect(partial.foodCost.coverage).toEqual({ branchesExpected: 2, branchesWithData: 2, minimumPercent: 40 });
    expect(partial.foodCost.status).toBeNull();
  });
  it('cero medido y ausencia no son equivalentes', async () => {
    state.food.forEach(row => { row.foodCostCents = 0; });
    expect((await calculate()).foodCost).toMatchObject({ cents: 0, percent: 0, status: 'OK' });
    state.food = [];
    expect((await calculate()).foodCost).toMatchObject({ percent: null, status: null,
      coverage: { branchesExpected: 3, branchesWithData: 0, minimumPercent: 0 } });
  });
  it.each(['tax', 'burden'])('el margen hereda la base derivada de %s', async kind => {
    if (kind === 'tax') state.taxCuts = 0; else state.burden = 10;
    const result = await calculate();
    expect(result.weakestSource).toBe('DERIVED');
    expect(result.healthyMarginStatus).toBeNull();
    expect(result.healthyMarginDeltaPoints).toBeNull();
  });
  it('el alcance de una sucursal usa un denominador de una sucursal', async () => {
    state.branches = [{ id: 'b' }];
    const result = await calculate('b');
    expect(result.foodCost).toMatchObject({ cents: 10000, coverage: {
      branchesExpected: 1, branchesWithData: 1, minimumPercent: 100 } });
  });
  it('no certifica el costo o margen si los cortes sólo cubren parte del período', async () => {
    state.saleDays = 1;
    const result = await calculate();
    expect(result.salesCoverage).toEqual({ branchesExpected: 3, branchesWithData: 3, minimumPercent: 50 });
    expect(result.foodCost.percent).toBe(30);
    expect(result.foodCost.status).toBeNull();
    expect(result.healthyMarginStatus).toBeNull();
    expect(result.salesDeltaPercent).toBeNull();
  });
  it('cobertura desconocida o sin sucursales no equivale a medición completa', async () => {
    state.food[0].coveragePercent = NaN;
    expect((await calculate()).foodCost.status).toBeNull();
    state.branches = [];
    const result = await calculate();
    expect(result.foodCost.coverage).toEqual({ branchesExpected: 0, branchesWithData: 0, minimumPercent: 0 });
    expect(result.healthyMarginStatus).toBeNull();
  });
  it('las consultas de cobertura conservan empresa y sucursal en SQL', async () => {
    state.branches = [{ id: 'b' }];
    await calculate('b');
    expect(state.predicates).toHaveLength(6);
    for (const predicate of state.predicates) {
      const query = new PgDialect().sqlToQuery(predicate);
      expect(query.params).toEqual(expect.arrayContaining(['company-a', 'b']));
    }
  });
});
