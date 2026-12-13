import { test, expect } from "@playwright/test";
import { startDateInputBrowserServer } from "../support/date-input-browser-server";

let harness: Awaited<ReturnType<typeof startDateInputBrowserServer>>;
test.beforeAll(async () => { harness = await startDateInputBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });

test("una fecha opcional fuera de rango bloquea el envío y conserva su valor ISO", async ({ page }) => {
  await page.goto(harness.url);
  const date = page.getByLabel("Fecha", { exact: true });
  await date.fill("04032026");
  await expect(date).toHaveValue("04/03/2026");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.locator("#submitted")).toBeEmpty();
  await expect(page.locator("#value")).toHaveText("2026-03-04");
  await date.fill("05032026");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
  await page.getByRole("button", { name: "Enviar", exact: true }).click();
  await expect(page.locator("#submitted")).toHaveText('{"date":"2026-03-05"}');
});

test("valida fechas reales, límites actualizados y campos obligatorios", async ({ page }) => {
  await page.goto(harness.url);
  const date = page.getByLabel("Fecha", { exact: true });
  for (const invalid of ["31022026", "29022025", "01042026", "12"]) {
    await date.fill(invalid);
    await date.blur();
    expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  }
  await date.fill("10032026");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
  await page.getByRole("button", { name: "Cambiar mínimo" }).click();
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await date.fill("20032026");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
  await page.getByRole("button", { name: "Limpiar", exact: true }).click();
  await expect(date).toBeEmpty();
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
  const required = page.getByLabel("Obligatoria", { exact: true });
  expect(await required.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await required.fill("29022024");
  expect(await required.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
});

test("calendario en español, máscara y campos sin controlar con navegador en inglés", async ({ page }) => {
  await page.goto(harness.url);
  const date = page.getByLabel("Fecha", { exact: true });
  await date.pressSequentially("05032026");
  await expect(date).toHaveValue("05/03/2026");
  await page.getByRole("button", { name: "Abrir calendario" }).first().click();
  await expect(page.getByRole("dialog")).toContainText("marzo 2026");
  await expect(page.getByRole("gridcell", { name: "4", exact: true }).first()).toBeDisabled();
  await page.getByRole("gridcell", { name: "6", exact: true }).click();
  await expect(date).toHaveValue("06/03/2026");
  await expect(page.locator('input[type="hidden"][name="date"]')).toHaveValue("2026-03-06");
  const uncontrolled = page.getByLabel("Sin controlar");
  await expect(uncontrolled).toHaveValue("05/03/2026");
  await uncontrolled.fill("31122026");
  await expect(page.locator('input[type="hidden"][name="uncontrolled"]')).toHaveValue("2026-12-31");
});

test("fecha y hora respetan los límites horarios del primer y último día", async ({ page }) => {
  await page.goto(harness.url);
  const date = page.getByLabel("Fecha y hora", { exact: true });
  const time = page.getByLabel("Hora", { exact: true });
  await expect(date).toHaveValue("05/03/2026");
  await expect(time).toHaveValue("10:30");
  await time.fill("08:59");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await time.fill("09:00");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
  await date.fill("06032026");
  await time.fill("18:01");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await time.fill("18:00");
  expect(await date.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
  await expect(page.locator('input[type="hidden"][name="datetime"]')).toHaveValue("2026-03-06T18:00");
});

for (const timezoneId of ["America/Mexico_City", "America/Tijuana", "Asia/Tokyo"]) {
  test(`las fechas civiles conservan su día en ${timezoneId}`, async ({ browser }) => {
    const context = await browser.newContext({ locale: "en-US", timezoneId });
    const page = await context.newPage();
    await page.goto(harness.url);
    await expect(page.locator("#civil")).toHaveText("05/03/2026 / 05/03/2026");
    await expect(page.getByLabel("Sin controlar")).toHaveValue("05/03/2026");
    await expect(page.locator("#contract")).toContainText("mar 5, 2026");
    await expect(page.locator("#contract")).toContainText("mar 6, 2026");
    await context.close();
  });
}

test("onboarding bloquea el fin anterior al inicio y envía fechas ISO", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${harness.url}onboarding`);
  await page.getByRole("combobox").nth(2).click();
  await page.getByRole("option", { name: /Ana Prueba/ }).click();
  const dates = page.getByPlaceholder("DD/MM/AAAA");
  await dates.nth(0).fill("05032026");
  await dates.nth(1).fill("04032026");
  expect(await dates.nth(1).evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await dates.nth(1).fill("06032026");
  const request = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/api/employees/lifecycle"));
  await page.getByRole("button", { name: "Crear Onboarding" }).click();
  expect((await request).postDataJSON()).toMatchObject({ startDate: "2026-03-05", targetEndDate: "2026-03-06" });
  expect(errors).toEqual([]);
});

test("onboarding propone hoy en México durante la noche, cuando UTC ya es mañana", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-03-06T03:00:00Z"));
  await page.goto(`${harness.url}onboarding`);
  await expect(page.getByPlaceholder("DD/MM/AAAA").first()).toHaveValue("05/03/2026");
});

test("gastos rechaza fechas imposibles y envía operación y vencimiento como ISO", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${harness.url}expenses`);
  await page.getByRole("button", { name: "Nuevo Gasto Operativo" }).click();
  await page.getByLabel("Monto ($ MXN)").fill("100");
  await page.getByLabel("Descripción / Concepto").fill("Prueba de fecha");
  const business = page.getByLabel("Fecha de Operación (opcional)");
  await business.fill("31022026");
  await business.blur();
  expect(await business.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
  await business.fill("05032026");
  await page.getByLabel("Fecha de Vencimiento (opcional)").fill("06032026");
  const request = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/api/expenses"));
  await page.getByRole("button", { name: "Guardar Gasto" }).click();
  expect((await request).postDataJSON()).toMatchObject({ businessDate: "2026-03-05", dueDate: "2026-03-06" });
  expect(errors).toEqual([]);
});
