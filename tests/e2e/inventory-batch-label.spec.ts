import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { startInventoryBrowserServer } from "../support/inventory-browser-server";
import { buildBatchLabelPayload } from "../../lib/inventory/batch-label";

test("imprime la etiqueta y abre la trazabilidad sin desbordar la pantalla móvil", async ({ page }) => {
  const { server, url } = await startInventoryBrowserServer();
  try {
    const item = { name: "Harina", sku: "H-1", unit: "KG" };
    const branch = { name: "Centro" };
    const batch = {
      id: "aaaaaaaa-0000-4000-8000-000000000011", lotNumber: "QR-101",
      item, itemName: item.name, itemSku: item.sku, branchName: branch.name, unit: item.unit,
      supplier: { name: "Proveedor" }, initialQuantity: 25, currentQuantity: 25,
      status: "AVAILABLE", expirationDate: new Date("2027-01-10"), receivedAt: new Date("2027-01-01"),
    };
    const label = buildBatchLabelPayload(batch, item, branch);
    await page.route("**/api/inventory/receiving?*", r => r.fulfill({ json: { receivings: [batch] } }));
    await page.route(`**/api/inventory/batches/${batch.id}/label`, r =>
      r.fulfill({ json: { success: true, data: { label } } }));
    await page.route("**/api/inventory/batches?*", r => r.fulfill({
      json: r.request().url().includes("trace=true")
        ? { success: true, batch, trace: { productions: [], waste: [], movements: [] } }
        : { batches: [batch] },
    }));
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await page.goto(url + "/dashboard/inventory/receiving");
    await page.getByRole("tab", { name: "Historial" }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Imprimir etiquetas" }).click();
    const pdf = await download;
    expect(pdf.suggestedFilename()).toBe("etiqueta-lote-QR-101.pdf");
    expect((await readFile(await pdf.path())).includes("/Subtype /Image")).toBe(true);
    expect(await overflow()).toBe(0);

    const trace = page.waitForResponse(`**/api/inventory/batches?id=${batch.id}&trace=true`);
    await page.goto(url + label.qrPayload);
    await expect(page.getByRole("dialog").getByText(batch.lotNumber, { exact: true })).toBeVisible();
    expect((await trace).ok()).toBe(true);
    expect(await overflow()).toBe(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await overflow()).toBe(0);
  } finally {
    await server.close();
  }
});
