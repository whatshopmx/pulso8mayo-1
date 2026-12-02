import { test, expect } from '@playwright/test';
import { startAssignmentBrowserServer } from '../support/assignment-browser-server';
import { line, type BranchPnL } from '../../lib/services/pnl-types';

let harness: Awaited<ReturnType<typeof startAssignmentBrowserServer>>;
test.beforeAll(async () => { harness = await startAssignmentBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });

function fixture(): BranchPnL {
  return { branchId: 'a', branchName: 'Condesa', sales: line(1160000, 1000000, 'MEASURED', 100, ''),
    foodCost: line(200000, 1000000, 'MEASURED', 100, ''), waste: line(0, 1000000, 'MEASURED', 100, ''),
    labor: line(300000, 1000000, 'MEASURED', 100, ''), operatingExpenses: line(100000, 1000000, 'MEASURED', 100, ''),
    pettyCash: line(0, 1000000, 'MEASURED', 100, ''), commissions: line(0, 1000000, 'MEASURED', 100, ''), operatingProfit: line(400000, 1000000, 'MEASURED', 100, ''),
    weakestLine: 'MEASURED', salesBase: { kind: 'NET_MEASURED', baseCents: 1000000, grossCents: 1160000,
      taxCents: 160000, cutsWithTax: 1, cutsCount: 1, note: 'IVA observado' } };
}

test('tabla y CSV utilizan la misma venta neta que los porcentajes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const branch = fixture();
  const period = { startDate: '2026-11-01', endDate: '2026-11-01', days: 1 };
  await page.route('**/api/finance/pnl**', route => route.fulfill({ json: { success: true, data:
    route.request().url().includes('/detail?') ? { branchId: 'a', line: 'sales', period, page: 1, pageSize: 25,
      totalCount: 1, totalCents: 1160000, hasMore: false, source: 'MEASURED', coveragePercent: 100,
      items: [{ id: 'cut-a', date: '2026-11-01', cents: 1160000, label: 'Corte', status: 'VALIDATED', costCenter: null }] }
      : { branches: [branch], meta: { period } } } }));
  await page.goto(harness.url + '?pnl');
  await page.waitForLoadState('networkidle');
  expect(errors).toEqual([]);
  const row = page.getByRole('row').filter({ hasText: 'Condesa' });
  await expect(row, JSON.stringify({ errors, body: await page.locator('body').innerText() })).toContainText('$10,000.00');
  await expect(row).not.toContainText('$11,600.00');
  await expect(row).toContainText('40%');
  const total = page.getByRole('row').filter({ hasText: 'TOTAL GRUPO' });
  await expect(total).toContainText('$10,000.00');
  await expect(total).toContainText('40%');
  await page.screenshot({ path: '.tmp/seed-audit-2026-12-01/pnl-net-fixed.png', fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /exportar/i }).click();
  const stream = await (await download).createReadStream();
  let csv = ''; for await (const chunk of stream!) csv += chunk.toString();
  expect(csv).toContain('Condesa,10000.00,20,0.00,30');
  expect(csv).toContain('TOTAL GRUPO,10000.00,20,0.00,30');
  await row.getByRole('button', { name: 'Ver detalle de ventas de Condesa' }).click();
  const detail = page.getByRole('region', { name: 'Ventas · Condesa' });
  await expect(detail).toContainText('Venta neta de Resultados');
  await expect(detail).toContainText('$10,000.00');
  await expect(detail).toContainText('$11,600.00 brutos − $1,600.00 de IVA = $10,000.00 netos');
  await expect(detail).not.toContainText('cambió desde');
});

test('un histórico sin base neta no aparece como venta neta o utilidad cero', async ({ page }) => {
  const branch = fixture(); delete branch.salesBase;
  await page.route('**/api/finance/pnl**', route => route.fulfill({ json: { success: true, data: { branches: [branch] } } }));
  await page.goto(harness.url + '?pnl');
  for (const name of ['Condesa', 'TOTAL GRUPO']) {
    const cells = page.getByRole('row').filter({ hasText: name }).getByRole('cell');
    await expect(cells.nth(1)).toHaveText('—');
    await expect(cells.nth(7)).toHaveText('—');
  }
  await expect(page.getByText(/Cobertura mínima declarada.*0%/).first()).toBeVisible();
});

test('un total derivado o parcial conserva su advertencia visible', async ({ page }) => {
  const branches = ['Condesa', 'Polanco', 'Roma'].map((name, i) => ({ ...fixture(), branchName: name, branchId: String(i) }));
  branches[1].labor = { ...branches[1].labor, source: 'DERIVED', coveragePercent: 40 };
  branches[1].salesBase = { ...branches[1].salesBase!, baseCents: 1080000, taxCents: 80000 };
  branches[1].operatingProfit = { ...branches[1].operatingProfit, cents: 480000 };
  await page.route('**/api/finance/pnl**', route => route.fulfill({ json: { success: true, data: { branches } } }));
  await page.goto(harness.url + '?pnl');
  const total = page.getByRole('row').filter({ hasText: 'TOTAL GRUPO' });
  await expect(total).toContainText('Aproximado');
  await expect(total).not.toContainText('Completo');
  await expect(total).toContainText('$30,800.00');
  await expect(total).toContainText('$12,800.00 · 41.6%');
  await expect(page.getByText(/Cobertura mínima declarada.*40%/).first()).toBeVisible();
  await page.screenshot({ path: '.tmp/seed-audit-2026-12-01/pnl-confidence-fixed.png', fullPage: true });
});

