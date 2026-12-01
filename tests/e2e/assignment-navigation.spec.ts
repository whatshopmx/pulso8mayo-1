import { expect, test } from '@playwright/test';
import { startAssignmentBrowserServer } from '../support/assignment-browser-server';
let harness: Awaited<ReturnType<typeof startAssignmentBrowserServer>>;
test.beforeAll(async () => { harness = await startAssignmentBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });
const stats = { total: 2, pending: 1, started: 0, completed: 1, overdue: 0, completedToday: 1 };
const row = (status: 'COMPLETED' | 'PENDING') => ({
  assignment: { id: `assignment-${status}`, instanceId: `instance-${status}`, assignedTo: 'pedro', status,
    dueDate: new Date(Date.now() + 3600000).toISOString(), isOverdue: false, priority: 'MEDIUM' },
  instance: { id: `instance-${status}`, workflowTemplateId: 'tpl-apertura-v1', status },
});
test.beforeEach(async ({ page }) => {
  await page.route('**/api/workflows/assignments/stats', route => route.fulfill({ json: { success: true, data: stats } }));
  await page.route('**/api/workflows/assignments?*', route => route.fulfill({ json: { success: true, data: [row('PENDING'), row('COMPLETED')] } }));
});
test('detalle de completada usa instanceId y ruta de lectura', async ({ page }) => {
  await page.goto(harness.url + '?tasks');
  await page.getByRole('button', { name: 'Ver Detalles' }).click();
  await expect(page).toHaveURL(/\/dashboard\/workflows\/review\/instance-COMPLETED$/);
});
test('iniciar abre el ejecutor de la instancia después de confirmar en servidor', async ({ page }) => {
  await page.route('**/api/workflows/assignments/assignment-PENDING/status', route => route.fulfill({ json: { success: true, data: { ...row('PENDING').assignment, status: 'STARTED' } } }));
  await page.goto(harness.url + '?tasks');
  await page.getByRole('button', { name: 'Iniciar Tarea' }).click();
  await expect(page).toHaveURL(/\/dashboard\/workflows\/instance-PENDING\/execute$/);
});
test('fallo al iniciar mantiene el estado sin falso éxito', async ({ page }) => {
  await page.route('**/api/workflows/assignments/assignment-PENDING/status', route => route.fulfill({ status: 403, json: { success: false } }));
  await page.goto(harness.url + '?tasks');
  await page.getByRole('button', { name: 'Iniciar Tarea' }).click();
  await expect(page).toHaveURL(/\?tasks$/);
  await expect(page.getByRole('alert')).toContainText('No pudimos actualizar');
  await expect(page.getByRole('button', { name: 'Iniciar Tarea' })).toBeVisible();
});
test('detalle de READONLY conserva la lectura sin ofrecer decisiones', async ({ page }) => {
  await page.route('**/api/workflows/executions/execution-a', route => route.fulfill({ json: {
    id: 'execution-a', status: 'COMPLETED', template: { name: 'Fumigación de prueba', steps: [] }, steps: [],
    createdAt: '2026-11-29T12:00:00Z', completedAt: '2026-11-29T13:00:00Z', score: 90, canReview: false,
  } }));
  await page.goto(harness.url + '?review');
  await expect(page.getByText('Fumigación de prueba').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rechazar', exact: true })).toHaveCount(0);
  await expect(page.getByText('Sólo lectura', { exact: true })).toBeVisible();
  await page.screenshot({ path: '.tmp/seed-audit-2026-12-01/readonly-fixed.png' });
});
test('supervisor autorizado conserva las decisiones de revisión', async ({ page }) => {
  await page.route('**/api/workflows/executions/execution-a', route => route.fulfill({ json: {
    id: 'execution-a', status: 'COMPLETED', template: { name: 'Fumigación de prueba', steps: [] }, steps: [],
    createdAt: '2026-11-29T12:00:00Z', completedAt: '2026-11-29T13:00:00Z', canReview: true,
  } }));
  await page.goto(harness.url + '?review');
  await expect(page.getByRole('button', { name: 'Aprobar', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rechazar', exact: true })).toBeVisible();
});
