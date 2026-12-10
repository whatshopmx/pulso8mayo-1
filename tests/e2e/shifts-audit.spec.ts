import { test, expect, type Page, type Route } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { startShiftsBrowserServer } from "../support/shifts-browser-server";
import { shiftCompleto } from "../fixtures/tenant-isolation";
import type { Shift, ShiftFilters, BulkShiftOperation } from "../../lib/types/shifts";

let harness: Awaited<ReturnType<typeof startShiftsBrowserServer>>;
test.beforeAll(async () => { harness = await startShiftsBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });

const employees = [
  { id: "ana", name: "Ana Centro", branchId: "centro", position: "CAJERO" },
  { id: "pedro", name: "Pedro Centro", branchId: "centro", position: "MESERO" },
  { id: "nora", name: "Nora Norte", branchId: "norte", position: "CAJERO" },
];
const branches = [{ id: "centro", name: "Centro" }, { id: "norte", name: "Norte" }];
const monday = "2026-10-05";
function shift(id: string, overrides: Partial<Shift> = {}) {
  return shiftCompleto({ id, userId: "ana", userName: "Ana Centro", branchId: "centro", branchName: "Centro", shiftDate: monday, ...overrides });
}

async function openSchedule(page: Page, rows: Shift[] = [], options: { validationFailure?: boolean; publishFailure?: boolean; holdValidation?: boolean } = {}) {
  const fixture = {
    rows: [...rows], reads: [] as ShiftFilters[], published: [] as string[][],
    validationFailure: options.validationFailure ?? false,
    publishFailure: options.publishFailure ?? false,
    holdValidation: options.holdValidation ?? false, heldValidations: [] as Route[],
    validationCalls: 0, operations: [] as BulkShiftOperation[],
    errors: [] as string[],
  };
  page.on("pageerror", (error) => fixture.errors.push(error.message));
  await page.clock.install({ time: new Date("2026-10-07T12:00:00-06:00") });
  await page.route("**/fixture/catalog", (route) => route.fulfill({ json: { branches, employees, roles: ["CAJERO", "MESERO"], sinAlcance: false } }));
  await page.route("**/fixture/templates", (route) => route.fulfill({ json: [
    { name: "Mañana", role: "CAJERO", startTime: "07:00", endTime: "15:00", daysOfWeek: [1, 2, 3, 4, 5], isActive: true },
  ] }));
  await page.route("**/fixture/shifts?*", (route) => {
    const filters = JSON.parse(new URL(route.request().url()).searchParams.get("filters")!) as ShiftFilters;
    fixture.reads.push(filters);
    const filtered = fixture.rows.filter((row) =>
      (!filters.startDate || row.shiftDate >= filters.startDate) &&
      (!filters.endDate || row.shiftDate <= filters.endDate) &&
      (!filters.branchId || row.branchId === filters.branchId) &&
      (!filters.role || row.role === filters.role) &&
      (!filters.status?.length || filters.status.includes(row.status)) &&
      (!filters.search || row.userName.toLocaleLowerCase().includes(filters.search.toLocaleLowerCase()))
    );
    return route.fulfill({ json: filtered });
  });
  await page.route("**/fixture/validate", (route) => {
    fixture.validationCalls++;
    if (fixture.holdValidation) { fixture.heldValidations.push(route); return; }
    return fixture.validationFailure
      ? route.fulfill({ status: 503, json: { error: "Validación no disponible" } })
      : route.fulfill({ json: { isValid: true, errors: [], warnings: [] } });
  });
  await page.route("**/api/vacations?*", (route) => route.fulfill({ json: { data: [{ id: "vac-pedro", userId: "pedro", startDate: monday, endDate: monday }] } }));
  await page.route("**/fixture/publish", (route) => {
    const { shiftIds } = route.request().postDataJSON() as { shiftIds: string[] };
    fixture.published.push(shiftIds);
    if (fixture.publishFailure) return route.fulfill({ status: 503, json: { error: "Publicación no disponible" } });
    fixture.rows = fixture.rows.map((row) => shiftIds.includes(row.id) ? { ...row, status: "PUBLISHED" } : row);
    return route.fulfill({ json: null });
  });
  const operationRows = (operation: BulkShiftOperation) => operation.employeeIds.map((employeeId) => ({
    employeeId, branchId: operation.branchId, role: operation.role, date: operation.startDate,
    startTime: operation.customStartTime, endTime: operation.customEndTime,
    canApply: true, warnings: [], employeeCount: 1,
  }));
  await page.route("**/fixture/template-preview?*", (route) => {
    const operation = JSON.parse(new URL(route.request().url()).searchParams.get("operation")!) as BulkShiftOperation;
    fixture.operations.push(operation);
    return route.fulfill({ json: operationRows(operation) });
  });
  await page.route("**/fixture/template-apply?*", (route) => {
    const operation = JSON.parse(new URL(route.request().url()).searchParams.get("operation")!) as BulkShiftOperation;
    const created = operationRows(operation).map((row) => shift(`${row.employeeId}-${row.date}`, {
      userId: row.employeeId, userName: employees.find((employee) => employee.id === row.employeeId)!.name,
      branchId: row.branchId, branchName: branches.find((branch) => branch.id === row.branchId)!.name,
      role: row.role, shiftDate: row.date, startTime: row.startTime, endTime: row.endTime,
    }));
    fixture.rows.push(...created);
    return route.fulfill({ json: { created, failed: [] } });
  });
  await page.goto(harness.url + "/shifts-audit", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "Vista Semanal" })).toBeVisible();
  await expect(page.getByText("Cargando turnos...")).toHaveCount(0);
  return fixture;
}

test("capturas de escritorio, móvil y tablet con contenido operativo real", async ({ page }) => {
  const fixture = await openSchedule(page, [shift("draft"), shift("published", { userId: "nora", userName: "Nora Norte", branchId: "norte", branchName: "Norte", status: "PUBLISHED", shiftDate: "2026-10-06" })]);
  await expect(page.getByText("Sin conflictos en la semana y sucursal", { exact: true })).toBeVisible();
  for (const width of [1440, 390, 1024]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.screenshot({ path: `.tmp/shifts-audit-${width}.png`, fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  expect(fixture.errors).toEqual([]);
});

test("una validación fallida no confirma ausencia de conflictos y permite reintentar", async ({ page }) => {
  const fixture = await openSchedule(page, [shift("draft")], { validationFailure: true });
  await expect(page.getByRole("button", { name: "Reintentar validación" })).toBeVisible();
  await expect(page.getByText("Sin conflictos esta semana", { exact: true })).toHaveCount(0);
  fixture.validationFailure = false;
  await page.getByRole("button", { name: "Reintentar validación" }).click();
  await expect(page.getByRole("button", { name: "Reintentar validación" })).toHaveCount(0);
  await expect(page.getByText("Sin conflictos en la semana y sucursal", { exact: true })).toBeVisible();
  expect(fixture.validationCalls).toBeGreaterThan(1);
  expect(fixture.errors).toEqual([]);
});

test("el filtro Cancelado muestra el turno cancelado y permite exportarlo", async ({ page }) => {
  await openSchedule(page, [shift("cancelled", { status: "CANCELLED" })]);
  await page.getByRole("combobox", { name: "Filtrar por estado" }).click();
  await page.getByRole("option", { name: "Cancelado", exact: true }).click();
  await expect(page.getByRole("button", { name: "Exportar CSV" })).toBeEnabled();
  const table = page.getByRole("table");
  await expect(table.getByText("Cancelado", { exact: true })).toBeVisible();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar CSV" }).click();
  const csv = await readFile((await (await downloaded).path())!, "utf8");
  expect(csv).toContain('"CANCELLED"');
  expect(csv).toContain('"Ana Centro"');
});

test("publicar solicita confirmación y publica sólo los borradores visibles", async ({ page }) => {
  const fixture = await openSchedule(page, [
    shift("visible-draft"),
    shift("published", { status: "PUBLISHED", shiftDate: "2026-10-06" }),
    shift("cancelled", { status: "CANCELLED", shiftDate: "2026-10-07" }),
    shift("other-role", { userId: "pedro", userName: "Pedro Centro", role: "MESERO" }),
    shift("other-branch", { userId: "nora", userName: "Nora Norte", branchId: "norte", branchName: "Norte" }),
  ]);
  await page.getByRole("combobox", { name: "Filtrar por sucursal" }).click();
  await page.getByRole("option", { name: "Centro", exact: true }).click();
  await page.getByRole("combobox", { name: "Filtrar por rol" }).click();
  await page.getByRole("option", { name: "CAJERO", exact: true }).click();
  await page.getByRole("button", { name: /Revisar y publicar/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "Publicar turnos visibles" });
  await expect(dialog).toBeVisible();
  expect(fixture.published).toEqual([]);
  await expect(dialog).toContainText(/1.*borrador/);
  await dialog.getByRole("button", { name: "Publicar turnos", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(fixture.published).toEqual([["visible-draft"]]);
  expect(fixture.rows.find((row) => row.id === "visible-draft")!.status).toBe("PUBLISHED");
  expect(fixture.rows.find((row) => row.id === "other-role")!.status).toBe("DRAFT");
  expect(fixture.rows.find((row) => row.id === "other-branch")!.status).toBe("DRAFT");
  expect(fixture.rows.find((row) => row.id === "cancelled")!.status).toBe("CANCELLED");
  expect(fixture.errors).toEqual([]);
});

test("un error al publicar conserva el alcance y permite reintentar sin fingir éxito", async ({ page }) => {
  const fixture = await openSchedule(page, [shift("draft")], { publishFailure: true });
  await page.getByRole("button", { name: /Revisar y publicar/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "Publicar turnos visibles" });
  await dialog.getByRole("button", { name: "Publicar turnos", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("alert")).toBeVisible();
  expect(fixture.rows[0].status).toBe("DRAFT");
  fixture.publishFailure = false;
  await dialog.getByRole("button", { name: "Reintentar revisión", exact: true }).click();
  await dialog.getByRole("button", { name: "Publicar turnos", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(fixture.rows[0].status).toBe("PUBLISHED");
  expect(fixture.errors).toEqual([]);
});

test("la revisión bloquea publicar cuando la validación no está disponible", async ({ page }) => {
  const fixture = await openSchedule(page, [shift("draft")]);
  await expect.poll(() => fixture.validationCalls).toBeGreaterThan(0);
  fixture.validationFailure = true;
  await page.getByRole("button", { name: /Revisar y publicar/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "Publicar turnos visibles" });
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Publicar turnos", exact: true })).toBeDisabled();
  expect(fixture.published).toEqual([]);
});

test("la revisión muestra el conflicto bloqueante y nunca publica ese lote", async ({ page }) => {
  const fixture = await openSchedule(page, [shift("draft")]);
  await expect(page.getByText("Sin conflictos en la semana y sucursal", { exact: true })).toBeVisible();
  await page.route("**/fixture/validate", (route) => route.fulfill({ json: {
    isValid: false, warnings: [], errors: [{ shiftId: "draft", type: "SHIFT_OVERLAP", severity: "error", message: "Ana tiene dos turnos que se solapan." }],
  } }));
  await page.getByRole("button", { name: /Revisar y publicar/ }).click();
  const dialog = page.getByRole("alertdialog", { name: "Publicar turnos visibles" });
  await expect(dialog.getByRole("alert")).toContainText("Ana tiene dos turnos que se solapan.");
  await expect(dialog.getByRole("button", { name: "Publicar turnos", exact: true })).toBeDisabled();
  expect(fixture.published).toEqual([]);
});

test("una validación tardía de la semana anterior no reemplaza la semana vigente", async ({ page }) => {
  const fixture = await openSchedule(page, [shift("previous"), shift("next", { shiftDate: "2026-10-12" })], { holdValidation: true });
  await expect.poll(() => fixture.heldValidations.length).toBeGreaterThan(0);
  fixture.holdValidation = false;
  await page.getByRole("button", { name: "Semana siguiente", exact: true }).click();
  await expect(page.getByText("Sin conflictos en la semana y sucursal", { exact: true })).toBeVisible();
  for (const route of fixture.heldValidations) await route.fulfill({ json: {
    isValid: false, warnings: [], errors: [{ shiftId: "previous", type: "SHIFT_OVERLAP", severity: "error", message: "Conflicto obsoleto de la semana anterior" }],
  } });
  await page.clock.runFor(100);
  await expect(page.getByText("Sin conflictos en la semana y sucursal", { exact: true })).toBeVisible();
  await expect(page.getByText("Conflicto obsoleto de la semana anterior")).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});

test("plantillas y lote heredan semana/sucursal y muestran la semana realmente aplicada", async ({ page }) => {
  const fixture = await openSchedule(page);
  await page.getByRole("combobox", { name: "Filtrar por sucursal" }).click();
  await page.getByRole("option", { name: "Centro", exact: true }).click();
  await page.getByRole("button", { name: "Semana siguiente", exact: true }).click();
  await page.getByRole("tab", { name: "Plantillas", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Sucursal", exact: true })).toHaveValue("centro");
  await expect(page.getByLabel("Desde", { exact: true })).toHaveValue("2026-10-12");
  await expect(page.getByLabel("Hasta", { exact: true })).toHaveValue("2026-10-18");
  await page.getByRole("tab", { name: "Asignación Masiva", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "Sucursal", exact: true })).toHaveValue("centro");
  await expect(page.getByLabel("Desde", { exact: true })).toHaveValue("2026-10-12");
  await page.getByRole("combobox", { name: "Rol del turno", exact: true }).selectOption("CAJERO");
  await page.getByLabel("Desde", { exact: true }).fill("2026-10-19");
  await page.getByLabel("Hasta", { exact: true }).fill("2026-10-19");
  await page.getByRole("checkbox", { name: /Ana Centro/ }).check();
  await page.getByRole("button", { name: "Vista previa", exact: true }).click();
  await page.getByRole("button", { name: "Confirmar aplicación", exact: true }).click();
  await page.getByRole("button", { name: "Ver turnos en Vista Semanal", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Vista Semanal", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => fixture.reads.at(-1)?.startDate).toBe("2026-10-19");
  await expect(page.getByRole("table").getByText("Borrador", { exact: true })).toBeVisible();
  expect(fixture.operations[0]).toMatchObject({ branchId: "centro", startDate: "2026-10-19", employeeIds: ["ana"] });
  expect(fixture.errors).toEqual([]);
});

test("el lote permite buscar y seleccionar resultados de la sucursal sin incluir otras", async ({ page }) => {
  const fixture = await openSchedule(page);
  await page.getByRole("combobox", { name: "Filtrar por sucursal" }).click();
  await page.getByRole("option", { name: "Centro", exact: true }).click();
  await page.getByRole("tab", { name: "Asignación Masiva", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /Nora Norte/ })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Rol del turno", exact: true }).selectOption("CAJERO");
  await page.getByRole("textbox", { name: "Buscar empleados", exact: true }).fill("Ana");
  await page.getByRole("button", { name: "Seleccionar resultados", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: /Ana Centro/ })).toBeChecked();
  await page.getByRole("textbox", { name: "Buscar empleados", exact: true }).fill("");
  await expect(page.getByRole("checkbox", { name: /Pedro Centro/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Vista previa", exact: true }).click();
  await expect(page.getByRole("region", { name: "Vista previa de turnos" })).toBeVisible();
  expect(fixture.operations[0].employeeIds).toEqual(["ana"]);
  expect(fixture.errors).toEqual([]);
});

test("la búsqueda local no consulta por tecla y la navegación sólo pide la semana activa", async ({ page }) => {
  // El servicio real deja userName/branchName como IDs; el catálogo contiene
  // sus nombres. La búsqueda debe usar el nombre resuelto, sin otra lectura.
  const fixture = await openSchedule(page, [shift("draft", { userName: "ana", branchName: "centro" })]);
  await expect.poll(() => fixture.reads.length).toBeGreaterThan(0);
  expect(fixture.reads.at(-1)).toMatchObject({ startDate: "2026-10-05", endDate: "2026-10-11" });
  const readsBeforeSearch = fixture.reads.length;
  await page.getByRole("textbox", { name: "Buscar empleado", exact: true }).pressSequentially("Ana Centro", { delay: 30 });
  await page.clock.runFor(500);
  await expect(page.getByRole("table").getByText("Borrador", { exact: true })).toBeVisible();
  await expect(page.getByRole("table").getByRole("button", { name: /Editar turno de Ana Centro/ })).toBeVisible();
  expect(fixture.reads).toHaveLength(readsBeforeSearch);
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportar CSV" }).click();
  const download = await downloading;
  expect(await readFile((await download.path())!, "utf8")).toContain('"Ana Centro","Centro"');
  await page.getByRole("button", { name: "Semana siguiente", exact: true }).click();
  await expect.poll(() => fixture.reads.at(-1)?.startDate).toBe("2026-10-12");
  expect(fixture.reads.at(-1)).toMatchObject({ endDate: "2026-10-18" });
  expect(fixture.reads.at(-1)).not.toHaveProperty("search");
  expect(fixture.errors).toEqual([]);
});

test("móvil conserva horas, vacaciones y personal sin turno sin desbordar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await openSchedule(page, [shift("draft")]);
  await expect(page.getByRole("table")).toBeHidden();
  const availability = page.getByRole("region", { name: "Disponibilidad del personal" });
  await expect(availability).toBeVisible();
  await expect(availability).toContainText("Ana Centro");
  await expect(availability).toContainText("Pedro Centro");
  await expect(availability).toContainText(/8\s*h|8.*horas/);
  await expect(availability).toContainText("Vacaciones");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(fixture.errors).toEqual([]);
});

test("las acciones operativas tienen áreas táctiles de al menos 44 píxeles", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 900 });
  await openSchedule(page, [shift("draft")]);
  await expect(page.getByRole("table")).toBeVisible();
  const controls = page.locator("button").filter({ visible: true });
  const sizes = await controls.evaluateAll((buttons) => buttons
    .filter((button) => {
      const label = button.getAttribute("aria-label") || button.textContent || "";
      return /Agregar|Editar turno|Acciones del turno|conflicto.*LFT|Vista Semanal|Plantillas|Asignación Masiva|Semana anterior|Semana siguiente/.test(label);
    })
    .map((button) => {
      const rect = button.getBoundingClientRect();
      return { label: button.getAttribute("aria-label") || button.textContent, width: rect.width, height: rect.height };
    }));
  expect(sizes.length).toBeGreaterThan(5);
  expect(sizes.filter((size) => size.width < 44 || size.height < 44)).toEqual([]);
});
