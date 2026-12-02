import { expect, test } from '@playwright/test';
import { startAssignmentBrowserServer } from '../support/assignment-browser-server';
let harness: Awaited<ReturnType<typeof startAssignmentBrowserServer>>;
test.beforeAll(async () => { harness = await startAssignmentBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });
const rows = Array.from({ length: 121 }, (_, index) => ({
  assignment: { id: `a-${index}`, instanceId: `i-${index}`, assignedTo: 'pedro', status: index < 100 ? 'PENDING' : 'COMPLETED',
    dueDate: index === 0 ? null : new Date(Date.now() + 3600000).toISOString(), isOverdue: false, priority: 'MEDIUM' },
  instance: { id: `i-${index}`, workflowTemplateId: 'tpl-apertura-v2', templateName: `Apertura ${index + 1}`, status: index < 100 ? 'PENDING' : 'COMPLETED' },
}));
test('acota la lista, conserva filtros y no trata completadas o fechas ausentes como vencidas', async ({ page }) => {
  const requests: string[] = [];
  await page.route('**/api/workflows/assignments/stats', route => route.fulfill({ json: {
    success: true, data: { total: 121, pending: 100, started: 0, completed: 21, overdue: 0, completedToday: 0 },
  } }));
  await page.route('**/api/workflows/assignments?*', route => {
    const url = new URL(route.request().url()); requests.push(url.search);
    const data = rows.filter(row => !url.searchParams.get('status') || row.assignment.status === url.searchParams.get('status'));
    const current = Number(url.searchParams.get('page') || 1);
    return route.fulfill({ headers: { 'X-Total-Count': String(data.length), 'X-Page-Size': '25' },
      json: { success: true, data: data.slice((current - 1) * 25, current * 25) } });
  });
  await page.goto(harness.url + '?tasks');
  await expect(page.getByRole('article')).toHaveCount(25);
  const first = page.getByRole('article', { name: 'Apertura 1', exact: true });
  await expect(first).toContainText('Sin vencimiento');
  await expect(first).not.toContainText('Vencido');
  await expect(page.getByText('Página 1 de 5', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Siguiente página' }).click();
  await expect(page.getByRole('article', { name: 'Apertura 26', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Apertura 1', exact: true })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Estado de las tareas' }).click();
  await page.getByRole('option', { name: 'Completado', exact: true }).click();
  await expect(page.getByText('Página 1 de 1', { exact: true })).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(21);
  await expect(page.getByRole('button', { name: 'Siguiente página' })).toBeDisabled();
  expect(requests.at(-1)).toContain('page=1');
  expect(requests.at(-1)).toContain('status=COMPLETED');
});
