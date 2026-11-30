import { test, expect, type Page } from "@playwright/test";
import { startShiftsBrowserServer } from "../support/shifts-browser-server";

/**
 * C17.3 — V2 del recorrido de transferencias: el rechazo del servidor se ve.
 *
 * Las pruebas unitarias de C17.3 comprueban que la ruta responde 403 con el
 * motivo y que no escribe nada. Lo que no mostraban es lo único que importa
 * para quien opera: que ese motivo llegue a la pantalla con su texto, y que la
 * pantalla ofrezca exactamente las acciones que su sucursal puede ejecutar —
 * el destino aprueba, el origen envía, el destino recibe.
 *
 * Esta prueba encontró el hueco que justificaba el recorrido: una transferencia
 * `APPROVED` no aparecía en ninguna pestaña, así que el origen no tenía forma
 * de enviarla. Ahora vive en «Por Enviar» y hay una prueba que lo fija.
 *
 * La pantalla y sus componentes son los reales; la API responde lo que cada
 * prueba enruta. La autorización vive en `transfer-scope.test.ts`.
 */

const RAMA_A1 = "a1000001-0000-4000-8000-000000000001";
const RAMA_A2 = "a1000001-0000-4000-8000-000000000002";
const RAMA_A3 = "a1000001-0000-4000-8000-000000000003";
const TRANSFERENCIA = "cccccccc-0000-4000-8000-000000000001";

const RAMAS = [
  { id: RAMA_A1, name: "P centro" },
  { id: RAMA_A2, name: "P norte" },
  { id: RAMA_A3, name: "P sur" },
];

const MENSAJE_LADO =
  "Esta transferencia no pertenece a tu sucursal: el lado que ejecuta esta acción es el otro extremo.";

const MENSAJE_SUCURSAL =
  "La sucursal seleccionada no existe para esta empresa. Recarga el catálogo e inténtalo de nuevo.";

const linea = () => ({
  id: "linea-1",
  itemId: "aaaaaaaa-0000-4000-8000-000000000001",
  itemName: "Pollo",
  itemSku: "POL-01",
  itemUnit: "KG",
  requestedQuantity: 5,
  approvedQuantity: null,
  shippedQuantity: null,
  receivedQuantity: null,
});

const transferencia = (estado: string, desde: string, hacia: string, id = TRANSFERENCIA) => ({
  transfer: {
    id,
    transferNumber: `TRF-202610-${id === TRANSFERENCIA ? "0007" : "0008"}`,
    fromBranchId: desde,
    toBranchId: hacia,
    status: estado,
    requestedBy: "user-gerente-a1",
    requestedAt: "2026-10-13T10:00:00.000Z",
  },
  items: [linea()],
});

let harness: Awaited<ReturnType<typeof startShiftsBrowserServer>>;
test.beforeAll(async () => { harness = await startShiftsBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });

const erroresDe = (page: Page) => {
  const errores: string[] = [];
  page.on("pageerror", (error) => errores.push(error.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("Failed to load resource")) errores.push(m.text());
  });
  return errores;
};

/** Estado de la capacidad que publica la API (QSR-04). */
const CAPACIDAD_PENDIENTE = {
  enabled: false,
  blockedActions: ["ship", "receive"],
  code: "INVENTORY_TRANSFER_TRACEABILITY_PENDING",
  reason:
    "El envío y la recepción de transferencias están deshabilitados mientras se corrige la trazabilidad de lotes, caducidades y costo (QSR-08/09). Puedes crear, aprobar y rechazar transferencias y consultar el historial.",
};

const CAPACIDAD_HABILITADA = {
  enabled: true,
  blockedActions: [] as string[],
  code: "INVENTORY_TRANSFER_TRACEABILITY_ENABLED",
  reason: "",
};

/** Enruta el listado con las transferencias que la prueba necesita. */
async function listar(page: Page, Transfers: unknown[], capability: unknown = CAPACIDAD_PENDIENTE) {
  await page.route("**/api/inventory/transfers?*", (route) =>
    route.fulfill({ json: { transfers: Transfers, capabilities: capability } }),
  );
}

/** Enruta la transición de una transferencia con el status que se le pida. */
async function transicion(page: Page, status: number, error: string) {
  await page.route("**/api/inventory/transfers/**", (route) =>
    route.fulfill({ status, json: { error } }),
  );
}

/** Abre la pantalla con la sucursal activa fijada antes de cargar el módulo. */
async function abrir(page: Page, sucursal: string) {
  await page.addInitScript(
    ({ ramas, seleccion }) => {
      const ventana = window as unknown as Record<string, unknown>;
      ventana.__ramasPrueba = ramas;
      ventana.__sucursalPrueba = seleccion;
    },
    { ramas: RAMAS, seleccion: sucursal },
  );
  await page.goto(`${harness.url}/transfers`);
  await expect(page.getByRole("tab", { name: /Pendientes/ })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  // La pantalla usa el hook real de sucursales: se enruta su respuesta.
  await page.route("**/api/branches*", (route) =>
    route.fulfill({ json: { success: true, data: RAMAS } }),
  );
  await listar(page, []);
  await transicion(page, 403, MENSAJE_LADO);
  await page.route("**/api/inventory/transfers", (route) =>
    route.fulfill({ status: 403, json: { error: MENSAJE_LADO } }),
  );
});

test("el motivo del 403 del servidor aparece en pantalla al aprobar desde el lado que no toca", async ({ page }) => {
  const errores = erroresDe(page);
  // El listado sitúa la sucursal activa como destino, así que la pantalla
  // habilita «Aprobar»; el servidor la rechaza porque la sesión del operador
  // está en la otra punta de la transferencia. El motivo tiene que llegar.
  await listar(page, [transferencia("PENDING", RAMA_A1, RAMA_A2)]);
  await abrir(page, RAMA_A2);

  await page.getByRole("tab", { name: /Por Aprobar/ }).click();
  await page.getByRole("button", { name: "Ver Detalle" }).first().click();
  await page.getByRole("button", { name: /^Aprobar$/ }).click();

  await expect(page.getByText(MENSAJE_LADO)).toBeVisible();
  expect(errores).toEqual([]);
});

test("el origen ve la transferencia aprobada esperando envío y la envía", async ({ page }) => {
  const errores = erroresDe(page);
  await transicion(page, 200, "");
  await page.route("**/api/inventory/transfers/**", (route) =>
    route.fulfill({ json: { success: true, transfer: transferencia("APPROVED", RAMA_A1, RAMA_A2).transfer } }),
  );
  // QSR-04 — el envío sólo está disponible con la trazabilidad por lote
  // corregida; la prueba simula ese estado porque aquí se verifica la pantalla.
  await listar(page, [transferencia("APPROVED", RAMA_A1, RAMA_A2)], CAPACIDAD_HABILITADA);
  await abrir(page, RAMA_A1);

  // Antes de C17.3 esto no existía: la aprobada no salía en ninguna pestaña y
  // el botón «Enviar» no tenía por dónde pulsarse.
  const pestana = page.getByRole("tab", { name: "Por Enviar (1)" });
  await expect(pestana).toBeVisible();
  await pestana.click();

  await page.getByRole("button", { name: "Ver Detalle" }).first().click();
  await page.getByRole("button", { name: /^Enviar$/ }).click();

  await expect(page.getByText(/Transferencia enviada exitosamente/)).toBeVisible();
  expect(errores).toEqual([]);
});

test("con la trazabilidad pendiente, la pantalla explica y no ofrece enviar ni recibir", async ({ page }) => {
  const errores = erroresDe(page);
  await listar(page, [transferencia("APPROVED", RAMA_A1, RAMA_A2)]);
  await abrir(page, RAMA_A1);

  // QSR-04 — P0-01: el servidor rechaza enviar/recibir (503) mientras se
  // corrige el lote. La pantalla debe decirlo y no dejar pulsar el botón.
  await expect(page.getByText(/trazabilidad de lotes, caducidades y costo/)).toBeVisible();
  await page.getByRole("tab", { name: "Por Enviar (1)" }).click();
  await page.getByRole("button", { name: "Ver Detalle" }).first().click();

  await expect(page.getByRole("button", { name: /^Enviar$/ })).toBeDisabled();
  await expect(page.getByText(/Transferencia enviada exitosamente/)).toHaveCount(0);
  expect(errores).toEqual([]);
});

test("la pantalla no ofrece enviar una transferencia cuyo origen es otra sucursal", async ({ page }) => {
  await listar(page, [transferencia("APPROVED", RAMA_A1, RAMA_A2)]);
  await abrir(page, RAMA_A2);

  await page.getByRole("tab", { name: /Por Enviar/ }).click();
  await expect(page.getByText("Sin transferencias")).toBeVisible();

  // Y tampoco aparece en la del destino, que sólo trae lo pendiente de aprobar:
  // una aprobada es del origen hasta que sale.
  await page.getByRole("tab", { name: /Por Aprobar/ }).click();
  await expect(page.getByText("Sin transferencias")).toBeVisible();
  await expect(page.getByRole("button", { name: /Enviar/ })).toHaveCount(0);
});

test("una lista que el servidor rechaza no muestra transferencias y nombra el motivo", async ({ page }) => {
  await page.route("**/api/inventory/transfers?*", (route) =>
    route.fulfill({ status: 400, json: { error: MENSAJE_SUCURSAL } }),
  );
  await abrir(page, RAMA_A2);

  await page.getByRole("tab", { name: /Por Aprobar/ }).click();
  await expect(page.getByText("Sin transferencias")).toBeVisible();
  await expect(page.getByText(MENSAJE_SUCURSAL)).toBeVisible();
});

test("cada pestaña cuenta sólo lo que la sucursal ve", async ({ page }) => {
  await listar(page, [
    // P norte (activa) es el destino: aparece en «Por Aprobar».
    transferencia("PENDING", RAMA_A1, RAMA_A2),
    // Otra sucursal: el servidor no debería devolverla, y si lo hiciera la
    // pantalla no la filtraría por su cuenta.
    transferencia("PENDING", RAMA_A1, RAMA_A3, "ajena"),
  ]);
  await abrir(page, RAMA_A2);

  await expect(page.getByRole("tab", { name: "Por Aprobar (1)" })).toBeVisible();
  await page.getByRole("tab", { name: "Por Aprobar (1)" }).click();
  await expect(page.getByText("TRF-202610-0007")).toBeVisible();
  await expect(page.getByText("TRF-202610-0008")).toHaveCount(0);
});

/** Envío repartido en dos lotes: la pantalla debe capturar la recepción por lote. */
const envioConLotes = () => ({
  ...transferencia("IN_TRANSIT", RAMA_A1, RAMA_A2),
  items: [{
    ...linea(),
    shippedQuantity: 2,
    allocations: [
      { id: "asignacion-1", quantity: "0.5000", lotNumber: "LOTE-TEMPRANO", expirationDate: "2030-01-01T00:00:00.000Z" },
      { id: "asignacion-2", quantity: "1.5000", lotNumber: "LOTE-TARDIO", expirationDate: "2030-02-01T00:00:00.000Z" },
    ],
  }],
});

test("QSR-09: la recepción se captura por lote cuando el envío tiene desglose", async ({ page }) => {
  const capturado: unknown[] = [];
  await page.route("**/api/inventory/transfers/**", async (route) => {
    if (route.request().method() === "PATCH") {
      capturado.push(JSON.parse(route.request().postData() ?? "{}"));
    }
    await route.fulfill({ json: { success: true, transfer: envioConLotes().transfer } });
  });
  await listar(page, [envioConLotes()], CAPACIDAD_HABILITADA);
  await abrir(page, RAMA_A2);

  await page.getByRole("tab", { name: /En Tránsito/ }).click();
  await page.getByRole("button", { name: "Ver Detalle" }).first().click();

  // Un campo por lote, con su caducidad y su cantidad enviada.
  const temprano = page.getByLabel("Recibido del lote LOTE-TEMPRANO");
  const tardio = page.getByLabel("Recibido del lote LOTE-TARDIO");
  await expect(temprano).toHaveValue("0.5");
  await expect(tardio).toHaveValue("1.5");

  await temprano.fill("0.4");
  await page.getByRole("button", { name: /Confirmar Recepción/ }).click();

  expect(capturado[0]).toMatchObject({
    action: "receive",
    items: [{
      id: "linea-1",
      allocations: [
        { id: "asignacion-1", receivedQuantity: 0.4 },
        { id: "asignacion-2", receivedQuantity: 1.5 },
      ],
    }],
  });
});