import { expect, test, type Page } from "@playwright/test";
import { startExceptionsBrowserServer } from "../support/exceptions-browser-server";

let harness: Awaited<ReturnType<typeof startExceptionsBrowserServer>>;
test.beforeAll(async () => { harness = await startExceptionsBrowserServer(); }, 120_000);
test.afterAll(async () => { await harness?.server.close(); });
const description = "La cámara de refrigeración sigue a 12 °C después del ajuste. Revisa el compresor y traslada los alimentos a otra cámara antes de reiniciar el servicio.";
const row = {
  id: "exception-a", domain: "INCIDENT", qsrCategory: "INOCUIDAD", sourceTable: "exceptions",
  branchId: "branch-a", branchName: "Centro", severity: "critical", title: "Cámara fuera de temperatura",
  description, status: "OPEN", assignedTo: "ana", detectedAt: "2026-12-01T12:00:00Z",
  resolvedAt: null, resolutionNotes: null, deepLinkUrl: "/dashboard/incidents",
  lifecycle: { status: "OPEN", ownerId: "ana", slaDueAt: null },
};

async function prepare(page: Page, rows = [row], people = { unavailable: false }) {
  const pending = new Set<string>();
  page.on("request", request => pending.add(request.url()));
  page.on("requestfinished", request => pending.delete(request.url()));
  page.on("pageerror", error => console.error("Exception UI runtime:", error.message));
  page.on("console", message => { if (message.type() === "error") console.error("Exception UI console:", message.text()); });
  page.on("requestfailed", request => console.error("Exception UI request:", request.url(), request.failure()?.errorText));
  await page.route("**/api/group/exceptions", r => r.fulfill({ json: { success: true, data: rows } }));
  await page.route("**/api/exceptions/assignees", r => r.fulfill(people.unavailable
    ? { status: 503, json: { success: false } }
    : { json: { success: true, data: [
    { id: "ana", name: "Ana López", role: "GERENTE", branchId: "branch-a", branchName: "Centro" },
    { id: "beto", name: "Beto Ruiz", role: "SUPERVISOR", branchId: "branch-b", branchName: "Norte" },
  ] } }));
  await page.goto(harness.url);
  try {
    await expect(page.getByRole("heading", { name: "Centro de Excepciones & Riesgos" })).toBeVisible();
  } catch (error) {
    console.error("Exception UI pending requests:", [...pending]);
    console.error("Exception UI document:", (await page.content()).slice(0, 1200));
    throw error;
  }
}

test("filtros anuncian selección y distinguen cero coincidencias de red vacía", async ({ page }) => {
  await prepare(page);
  const category = page.getByRole("button", { name: /Dinero & Caja/ });
  await category.click();
  await expect(category).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "No hay coincidencias con estos filtros" })).toBeVisible();
  await expect(page.getByText("Excelente", { exact: false })).toHaveCount(0);
  expect((await page.getByRole("button", { name: "Limpiar filtros", exact: true }).last().boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.getByRole("button", { name: "Limpiar filtros", exact: true }).last().click();
  await expect(page.getByText(row.title, { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Sucursal" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Severidad" })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("1 de 1");
});

test("asigna por nombre y muestra el contexto completo sin pedir IDs", async ({ page }) => {
  let assignment: unknown;
  await page.route("**/api/exceptions/exception-a/assign", async r => {
    assignment = r.request().postDataJSON();
    await r.fulfill({ json: { success: true } });
  });
  await prepare(page);
  await expect(page.getByText("Responsable: Ana López", { exact: true })).toBeVisible();
  await expect(page.getByText(description, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Buscar responsable" }).fill("Beto");
  await dialog.getByRole("radio", { name: /Beto Ruiz/ }).check();
  await dialog.getByRole("button", { name: "Asignar", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(assignment).toEqual({ ownerId: "beto", expectedStatus: "OPEN" });
});

test("evidencias preservan error con retry y el selector funciona por teclado", async ({ page }) => {
  let failed = true;
  await page.route("**/api/exceptions/exception-a/evidence", r => r.fulfill(failed
    ? { status: 503, json: { error: { message: "Consulta temporalmente no disponible." } } }
    : { json: { items: [] } }));
  await prepare(page);
  await page.getByRole("button", { name: "Evidencias", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("No se pudieron cargar las evidencias");
  await expect(dialog.getByText("Sin evidencias adjuntas", { exact: false })).toHaveCount(0);
  failed = false;
  await dialog.getByRole("button", { name: "Reintentar" }).click();
  await expect(dialog.getByText("Sin evidencias adjuntas", { exact: false })).toBeVisible();
  const choose = dialog.getByRole("button", { name: "Seleccionar archivo" });
  await choose.focus();
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Enter");
  await chooser;
});

test("red vacía tiene su propio mensaje", async ({ page }) => {
  await prepare(page, []);
  await expect(page.getByRole("heading", { name: "Sin excepciones activas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No hay coincidencias con estos filtros" })).toHaveCount(0);
});

test("no pide IDs ni permite asignar si falla el directorio; permite recuperarlo", async ({ page }) => {
  const people = { unavailable: true };
  await prepare(page, [row], people);
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("No se pudieron cargar los responsables");
  await expect(dialog.getByRole("button", { name: "Asignar", exact: true })).toBeDisabled();
  people.unavailable = false;
  await dialog.getByRole("button", { name: "Reintentar" }).click();
  await expect(dialog.getByRole("radio", { name: /Ana López/ })).toBeVisible();
  await dialog.getByRole("radio", { name: /Ana López/ }).check();
  await expect(dialog.getByRole("button", { name: "Asignar", exact: true })).toBeEnabled();
});

test("la misma cola funciona en escritorio, tablet, móvil y con texto ampliado", async ({ page }) => {
  const legacy = { ...row, id: "legacy-a", lifecycle: undefined, qsrCategory: "ABASTO",
    title: "Faltante en almacén", action: { label: "Revisar almacén", url: "/dashboard/inventory/alerts", whatsappSuggestedMessage: "Revisar faltante" } };
  await prepare(page, [row, legacy] as typeof row[]);
  for (const [name, width, height] of [["desktop", 1440, 1000], ["tablet", 768, 1024], ["mobile", 390, 844], ["narrow", 320, 740]] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.getByText(row.title, { exact: true })).toBeVisible();
    const dimensions = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
    expect(dimensions.content, `${name}: overflow`).toBeLessThanOrEqual(dimensions.viewport);
    for (const control of await page.getByRole("button").all()) {
      if (await control.isVisible()) expect((await control.boundingBox())!.height, `${name}: ${await control.textContent()}`).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: `.tmp/exceptions-${name}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.screenshot({ path: ".tmp/exceptions-dark.png", fullPage: true });
  await page.evaluate(() => { document.documentElement.classList.remove("dark"); document.documentElement.style.fontSize = "200%"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole("button", { name: "Preparar aviso en WhatsApp" })).toBeVisible();
  const whatsappBounds = (await page.getByRole("button", { name: "Preparar aviso en WhatsApp" }).boundingBox())!;
  expect(whatsappBounds.x + whatsappBounds.width).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Buscar responsable" })).toBeVisible();
  await page.screenshot({ path: ".tmp/exceptions-assignment-zoom.png", fullPage: true });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
});
