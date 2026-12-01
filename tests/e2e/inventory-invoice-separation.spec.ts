import { test, expect } from "@playwright/test";
import { startInventoryBrowserServer } from "../support/inventory-browser-server";
let harness: Awaited<ReturnType<typeof startInventoryBrowserServer>>;
test.beforeAll(async () => { harness = await startInventoryBrowserServer(); });
test.afterAll(async () => { await harness?.server.close(); });

for (const scenario of [
  { endpoint: "credit-notes", tab: "Notas de Crédito", empty: "No hay notas de crédito registradas" },
  { endpoint: "invoices", tab: "Historial y Conciliación", empty: "No hay facturas cargadas" },
  { endpoint: "products", tab: "Cargar Factura (XML)", empty: "" },
]) {
  test(`recupera ${scenario.endpoint} después de una falla sin mostrar un vacío falso`, async ({ page }) => {
    let failed = true;
    await page.route(`**/api/inventory/${scenario.endpoint}`, async route => {
      if (failed) return route.fulfill({ status: 503, json: { error: "Servicio no disponible" } });
      return route.continue();
    });
    await page.goto(`${harness.url}/inventory-invoices`);
    await page.getByRole("tab", { name: scenario.tab, exact: true }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    if (scenario.empty) await expect(page.getByText(scenario.empty, { exact: true })).toHaveCount(0);
    failed = false;
    await page.getByRole("button", { name: "Reintentar" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    if (scenario.endpoint === "invoices") await expect(page.getByText("F-123", { exact: true })).toBeVisible();
    if (scenario.endpoint === "credit-notes") await expect(page.getByText(scenario.empty, { exact: true })).toBeVisible();
  });
}

const xml = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" Serie="F" Folio="123"
  Fecha="2026-11-10T10:00:00" SubTotal="1000.00" Total="1160.00" Moneda="MXN">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Harina del Centro"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="Empresa"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="24121021" NoIdentificacion="HAR-001" Cantidad="10"
    ClaveUnidad="H87" Descripcion="Harina" ValorUnitario="100.00" Importe="1000.00"/></cfdi:Conceptos>
</cfdi:Comprobante>`;

test("T11 el historial de Inventario distingue compras, pendientes y gastos operativos", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${harness.url}/inventory-invoices`);
  await page.getByRole("tab", { name: /historial/i }).click();
  await expect(page.getByText("F-123", { exact: true })).toBeVisible();
  await expect(page.getByText("F-124", { exact: true })).toBeVisible();
  await expect(page.getByText("F-125", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Compra de inventario", { exact: true })).toBeVisible();
  await expect(page.getByText("Por clasificar", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ver detalle de factura F 123" })).toBeVisible();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`inventario-${width}.png`), fullPage: true });
  }
  await page.getByLabel("Destino", { exact: true }).click();
  await page.getByRole("option", { name: /Gasto operativo/ }).click();
  await expect(page.getByText("F-125", { exact: true })).toBeVisible();
  await expect(page.getByText("F-123", { exact: true })).toHaveCount(0);
  await page.getByLabel("Destino", { exact: true }).click();
  await page.getByRole("option", { name: "Todos los destinos" }).click();
  await expect(page.getByText("F-123", { exact: true })).toBeVisible();
  await expect(page.getByText("F-125", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("T11 la captura de Inventario declara compra y no elige la OC por ambigüedad", async ({ page }) => {
  const bodies: string[] = [];
  let purchaseOrders = [{ id: "oc-1", poNumber: "OC-1", status: "APPROVED", total: 116000 },
    { id: "oc-2", poNumber: "OC-2", status: "SENT", total: 50000 }];
  let purchaseOrderMatch = "AMBIGUOUS";
  await page.route("**/api/inventory/products", route => route.fulfill({ json:
    Array.from({ length: 1000 }, (_, index) => ({ id: `insumo-${index}`, name: `Insumo ${index}`, sku: `SKU-${index}` }))
  }));
  await page.route("**/api/inventory/invoices/upload", route => {
    bodies.push(route.request().postDataBuffer()?.toString() ?? "");
    return route.fulfill({ json: { success: true, destination: "INVENTORY_PURCHASE", purchaseOrderMatch, purchaseOrders,
      supplier: { id: "proveedor-1", name: "Harina del Centro", taxId: "AAA010101AAA" },
      invoice: { id: "inv-1", folio: "123", serie: "F", fecha: "2026-11-10", subTotal: 1000, total: 1160, moneda: "MXN",
        rfcEmisor: "AAA010101AAA", nombreEmisor: "Harina del Centro" },
      items: [{ concepto: { claveProdServ: "24121021", cantidad: 10, claveUnidad: "H87", descripcion: "Harina", valorUnitario: 100, importe: 1000 },
        matchedItemId: "insumo-1", matchedItemName: "Harina", matchedItemSku: "HAR-001", matchStatus: "MATCHED" }] } });
  });
  await page.goto(`${harness.url}/inventory-invoices`);
  await expect(page.getByText(/compras de inventario/i)).toBeVisible();
  await page.getByLabel("Seleccionar archivo XML de factura").setInputFiles({ name: "cfdi.xml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  await page.getByRole("button", { name: /Analizar Factura/i }).click();
  await expect(page.getByText(/No se vinculó ninguna automáticamente/i)).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Orden de compra a cerrar" })).toContainText("Sin orden");
  await expect(page.getByRole("combobox", { name: "Insumo para Harina" })).toBeVisible();
  await page.getByLabel("Buscar insumos por nombre o SKU").fill("SKU-999");
  const product = page.getByRole("combobox", { name: "Insumo para Harina" });
  await product.click();
  await expect(page.getByRole("option")).toHaveCount(2);
  await page.getByRole("option", { name: "Insumo 999 (SKU-999)", exact: true }).click();
  await page.getByLabel("Buscar insumos por nombre o SKU").fill("sin-coincidencias");
  await expect(product).toContainText("Insumo 999");
  expect(bodies.at(-1)).toContain("INVENTORY_PURCHASE");

  purchaseOrders = [{ id: "oc-1", poNumber: "OC-1", status: "APPROVED", total: 116000 }];
  purchaseOrderMatch = "UNIQUE";
  await page.getByRole("button", { name: /Cancelar/i }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: "cfdi.xml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  await page.getByRole("button", { name: /Analizar Factura/i }).click();
  await expect(page.getByRole("combobox", { name: "Orden de compra a cerrar" })).toContainText("OC-1");
  await expect(page.getByText(/No se vinculó ninguna automáticamente/i)).toHaveCount(0);
});

test("el reclamo tiene nombre accesible y acciones alcanzables en móvil y ambos temas", async ({ page }, info) => {
  const warnings: string[] = [];
  page.on("console", message => {
    if (/Dialog.*(Title|Description)|validateDOMNesting/.test(message.text())) warnings.push(message.text());
  });
  await page.route("**/api/inventory/invoices?id=*", route => route.fulfill({ json: {
    success: true,
    invoice: { id: "factura-123", folio: "123", serie: "F", uuid: "12345678-1234-1234-1234-123456789012",
      fecha: "2026-11-10", subtotal: 10000, taxAmount: 1600, total: 11600, matchStatus: "DISCREPANCY" },
    supplier: { name: "Harina del Centro" }, receivingReport: { id: "recepcion-123" },
    lines: [], matchDetails: { discrepancies: [{ description: "Cantidad recibida menor a la facturada" }], itemComparisons: [] },
  } }));
  await page.goto(`${harness.url}/inventory-invoices`);
  await page.getByRole("tab", { name: /Historial/ }).click();
  await page.getByRole("button", { name: "Ver detalle de factura F 123" }).click();
  await expect(page.getByRole("dialog", { name: /Factura: F-123/ })).toBeVisible();
  await page.getByRole("button", { name: "Generar Reclamo a Proveedor" }).click();
  const claim = page.getByRole("dialog", { name: "Reclamo formal a proveedor", exact: true });
  await expect(claim).toBeVisible();
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const dark of [false, true]) {
      await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
      expect(await claim.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      const share = claim.getByRole("button", { name: "Compartir por WhatsApp" });
      await share.scrollIntoViewIfNeeded();
      await expect(share).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`reclamo-${width}-${dark ? "dark" : "light"}.png`) });
    }
  }
  await page.keyboard.press("Escape");
  await expect(claim).toHaveCount(0);
  expect(warnings).toEqual([]);
});
