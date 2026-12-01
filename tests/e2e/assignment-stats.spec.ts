import { expect, test } from '@playwright/test';
import { startAssignmentBrowserServer } from '../support/assignment-browser-server';
let harness: Awaited<ReturnType<typeof startAssignmentBrowserServer>>;
test.beforeAll(async () => { harness = await startAssignmentBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });
const stats = { total: 405, pending: 0, started: 0, completed: 334, overdue: 71, completedToday: 2 };
test('muestra números desde data incluidos ceros', async ({ page }) => {
  await page.route('**/api/workflows/assignments/stats', route => route.fulfill({ json: { success: true, data: stats } }));
  await page.goto(harness.url);
  await expect(page.getByText('405', { exact: true })).toBeVisible();
  await expect(page.getByText('334', { exact: true })).toBeVisible();
  await expect(page.getByText('71', { exact: true })).toBeVisible();
  await expect(page.getByText('Pendientes', { exact: true })).toBeVisible();
  await expect(page.getByText('0', { exact: true })).toHaveCount(2);
  await page.screenshot({ path: '.tmp/seed-audit-2026-12-01/stats-fixed.png' });
});
test('un payload inválido o fallo no se presenta como cero y puede reintentarse', async ({ page }) => {
  let broken = true;
  await page.route('**/api/workflows/assignments/stats', route => route.fulfill({ json: broken ? { success: true, data: { total: 0 } } : { success: true, data: stats } }));
  await page.goto(harness.url);
  await expect(page.getByRole('alert')).toContainText('No pudimos cargar');
  broken = false;
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect(page.getByText('405', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
test('un 403 queda visible', async ({ page }) => {
  await page.route('**/api/workflows/assignments/stats', route => route.fulfill({ status: 403, json: { success: false } }));
  await page.goto(harness.url);
  await expect(page.getByRole('alert')).toContainText('No pudimos cargar');
});
