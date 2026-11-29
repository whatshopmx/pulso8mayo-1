import { test, expect } from '@playwright/test';
import { startLaborOverviewBrowserServer } from '../support/labor-overview-browser-server';

let harness: Awaited<ReturnType<typeof startLaborOverviewBrowserServer>>;
test.beforeAll(async () => { harness = await startLaborOverviewBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/employees?*', route => route.fulfill({ json: {
    success: true,
    data: [{ userId: 'employee-a', userName: 'Ana Martínez', branchId: '20000000-0000-4000-8000-000000000001' },
      { userId: 'employee-b', userName: 'Pedro Sánchez', branchId: '20000000-0000-4000-8000-000000000001' }],
    pagination: { page: 1, totalPages: 1 },
  } }));
});

test('el formulario cabe en móvil y conserva el recorrido de teclado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(harness.url);
  await page.getByRole('button', { name: 'Salida de Emergencia' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const employee = page.getByRole('combobox', { name: 'Empleado en Turno' });
  await expect(employee).toBeEnabled();
  await employee.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('textbox', { name: 'Motivo de Emergencia' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Salida de Emergencia' })).toBeFocused();
});

test('busca y pagina para seleccionar un empleado fuera del primer grupo', async ({ page }) => {
  await page.route('**/api/employees?*', route => {
    const params = new URL(route.request().url()).searchParams;
    const second = params.get('page') === '2';
    const search = params.get('search');
    const data = search ? [{ userId: 'employee-150', userName: 'Empleada 150' }]
      : [{ userId: second ? 'employee-26' : 'employee-a', userName: second ? 'Empleado 26' : 'Ana Martínez' }];
    return route.fulfill({ json: { success: true,
      data: data.map(employee => ({ ...employee, branchId: '20000000-0000-4000-8000-000000000001' })),
      pagination: { page: second ? 2 : 1, totalPages: search ? 1 : 2 } } });
  });
  await page.goto(harness.url);
  await page.getByRole('button', { name: 'Salida de Emergencia' }).click();
  await page.getByRole('button', { name: 'Cargar más empleados' }).first().click();
  const selector = page.getByRole('combobox', { name: 'Empleado en Turno' });
  await expect(selector).toBeEnabled();
  await selector.click();
  await expect(page.getByRole('option', { name: 'Empleado 26' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Buscar empleado en turno' }).fill('150');
  await expect(selector).toBeEnabled();
  await selector.click();
  await page.getByRole('option', { name: 'Empleada 150' }).click();
  await expect(selector).toContainText('Empleada 150');
});

test('un fallo al aprobar conserva la fila y permite reintentar', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/approvals?*', route => {
    attempts++;
    return route.fulfill(attempts === 1
      ? { status: 503, json: { error: { message: 'Servicio temporalmente no disponible' } } }
      : { json: { success: true } });
  });
  await page.goto(harness.url);
  await page.getByRole('button', { name: /Acciones rápidas/ }).click();
  const approve = page.getByRole('button', { name: 'Aprobar Ajuste de jornada a', exact: true });
  await approve.click();
  await expect(page.getByText('Servicio temporalmente no disponible', { exact: true })).toBeVisible();
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(approve).toHaveCount(0);
  expect(attempts).toBe(2);
});

test('resolver una fila actualiza los pendientes sin inventar filas ocultas', async ({ page }) => {
  await page.route('**/api/approvals?*', route => route.fulfill({ json: { success: true } }));
  await page.goto(harness.url);
  await page.getByRole('button', { name: /Acciones rápidas/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Aprobar Ajuste de jornada a', exact: true }).click();
  await expect(dialog.getByText('3 solicitudes esperan tu decisión.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: /Ver 1 más/ })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Aprobar Ajuste de jornada a', exact: true })).toHaveCount(0);
});

test('la salida usa la sucursal del empleado desde la vista de todas las sucursales', async ({ page }) => {
  let submitted: Record<string, unknown> | undefined;
  await page.route('**/api/employees?*', route => route.fulfill({ json: {
    success: true, data: [{ userId: 'employee-a', userName: 'Ana Martínez', branchId: '20000000-0000-4000-8000-000000000001' }],
    pagination: { page: 1, totalPages: 1 },
  } }));
  await page.route('**/api/labor/emergency-departure', route => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { success: true } });
  });
  await page.goto(harness.url + '/?all');
  await page.getByRole('button', { name: 'Salida de Emergencia' }).click();
  await page.getByRole('combobox', { name: 'Empleado en Turno' }).click();
  await page.getByRole('option', { name: /Ana Martínez/ }).click();
  await page.getByRole('textbox', { name: 'Motivo de Emergencia' }).fill('Asunto familiar');
  await page.getByRole('button', { name: 'Confirmar y Reasignar' }).click();
  await expect.poll(() => submitted?.branchId).toBe('20000000-0000-4000-8000-000000000001');
});

test('el catálogo recupera una carga fallida sin perder el motivo', async ({ page }) => {
  let unavailable = true;
  await page.route('**/api/employees?*', route => route.fulfill(unavailable
    ? { status: 503, json: { error: 'No disponible' } }
    : { json: { success: true, data: [{ userId: 'employee-a', userName: 'Ana Martínez', branchId: '20000000-0000-4000-8000-000000000001' }], pagination: { page: 1, totalPages: 1 } } }));
  await page.goto(harness.url);
  await page.getByRole('button', { name: 'Salida de Emergencia' }).click();
  await page.getByRole('textbox', { name: 'Motivo de Emergencia' }).fill('Asunto familiar');
  await expect(page.getByRole('button', { name: 'Reintentar carga' }).first()).toBeVisible();
  unavailable = false;
  await page.getByRole('button', { name: 'Reintentar carga' }).first().click();
  await expect(page.getByRole('combobox', { name: 'Empleado en Turno' })).toBeEnabled();
  await expect(page.getByRole('textbox', { name: 'Motivo de Emergencia' })).toHaveValue('Asunto familiar');
});

test('los controles caben en tamaños de teléfono, tablet y escritorio en ambos temas', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const dark of [false, true]) {
    await page.goto(harness.url + (dark ? '/?dark' : '/'));
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole('button', { name: 'Salida de Emergencia' }).click();
      const dialog = page.getByRole('dialog');
      await expect(page.getByRole('combobox', { name: 'Empleado en Turno' })).toBeEnabled();
      expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      const close = dialog.getByRole('button', { name: 'Cerrar salida de emergencia' });
      const box = await close.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
      if (width === 390 || width === 1440) await page.screenshot({ path: `.tmp/labor-final-${width}-${dark ? 'dark' : 'light'}.png` });
      await close.click();
      await expect(dialog).toBeHidden();
    }
    const trigger = page.getByRole('button', { name: /Acciones rápidas/ });
    await trigger.click();
    const drawer = page.getByRole('dialog');
    await drawer.getByRole('button', { name: 'Cerrar pendientes' }).click();
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  expect(errors).toEqual([]);
});
