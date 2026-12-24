import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";

// Real page/form in an isolated browser; HTTP fixtures never touch production data.
let server: { close: () => Promise<void> };
let url: string;
test.beforeAll(async () => {
  const requireVite = createRequire(require.resolve("vitest/package.json"));
  const { createServer } = await import(pathToFileURL(requireVite.resolve("vite")).href);
  const root = path.resolve(__dirname, "../..").replace(/\\/g, "/");
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
    import Detail from '@/app/dashboard/equipment/[id]/page';
    import {EquipmentForm} from '@/components/equipment/equipment-form';
    import {MaintenanceForm} from '@/components/equipment/maintenance-form';
    const params=Promise.resolve({id:'equipment-1'});
    createRoot(document.getElementById('root')).render(location.search.includes('maintenance')
      ? React.createElement(MaintenanceForm,{onSuccess:()=>document.title='Programado'}) : location.search.includes('create')
      ? React.createElement(EquipmentForm,{onSuccess:()=>document.title='Creado'}) : React.createElement(Detail,{params}));`;
  const instance = await createServer({ configFile: false, root, appType: "custom",
    cacheDir: path.join(root, ".tmp/equipment-browser-vite"),
    esbuild: { jsx: "automatic" }, css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": root }, dedupe: ["react", "react-dom"] },
    optimizeDeps: { entries: [], noDiscovery: true, include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
      "react-hook-form", "@hookform/resolvers/zod", "zod", "date-fns", "date-fns/locale", "react-day-picker",
      "lucide-react", "radix-ui", "@radix-ui/react-slot", "@radix-ui/react-dialog", "@radix-ui/react-select", "@radix-ui/react-label",
      "@radix-ui/react-popover", "@radix-ui/react-tabs", "@radix-ui/react-switch", "class-variance-authority", "clsx", "tailwind-merge"] },
    plugins: [{ name: "equipment-fixture", enforce: "pre",
      resolveId(id: string) { if (id === "/entry.tsx") return "\0equipment-entry.tsx"; if (id === "next/navigation") return "\0router"; },
      load(id: string) {
        if (id === "\0equipment-entry.tsx") return entry;
        if (id === "\0router") return "export const useRouter=()=>({push:()=>{}});";
      },
      configureServer(dev: { middlewares: { use: (handler: unknown) => void } }) {
        dev.middlewares.use((req: { url?: string }, res: { setHeader: (k: string, v: string) => void; end: (body: string) => void }, next: () => void) => {
          if (req.url?.split("?")[0] !== "/") return next();
          res.setHeader("Content-Type", "text/html");
          res.end('<html lang="es"><body><div id="root"></div><script type="module" src="/entry.tsx"></script></body></html>');
        });
      },
    }], server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await instance.listen(); server = instance; url = instance.resolvedUrls.local[0];
});
test.afterAll(async () => { await server?.close(); });
test.beforeEach(async ({ page }) => {
  page.on("pageerror", error => console.error("Equipment browser error:", error.message));
  page.on("console", message => { if (message.type() === "error") console.error("Equipment console:", message.text()); });
});

function equipment() { return { id: "equipment-1", name: "Horno original", equipmentCode: "HOR-1", type: "OVEN", status: "ACTIVE",
  purchasePrice: 125075, purchaseDate: "2026-12-01T18:30:00.000Z", nextMaintenanceDate: "2027-01-15T00:00:00.000Z",
  isCritical: false, warranties: [], maintenanceHistory: [], scheduledMaintenance: [] }; }

test("editar conserva identidad y fechas; recargar muestra el cambio sin alta", async ({ page }) => {
  let row = equipment(); let creates = 0; let updates = 0;
  await page.route("**/api/equipment/**", async route => {
    const request = route.request();
    if (request.url().includes("/analytics")) return route.fulfill({ json: { data: { analytics: null } } });
    if (request.method() === "PUT") { updates++; row = { ...row, ...request.postDataJSON() }; }
    await route.fulfill({ json: { success: true, data: row } });
  });
  await page.route("**/api/equipment", async route => { creates++; await route.fulfill({ json: { data: equipment() } }); });
  await page.goto(url);
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Tipo", { exact: false })).toBeDisabled();
  await dialog.getByLabel("Nombre del Equipo", { exact: false }).fill("Horno corregido");
  await dialog.getByRole("button", { name: "Guardar Equipo" }).click();
  await expect(dialog).toHaveCount(0);
  expect(updates).toBe(1); expect(creates).toBe(0); expect(row.id).toBe("equipment-1");
  expect(row.purchaseDate).toBe("2026-12-01T18:30:00.000Z"); expect(row.purchasePrice).toBe(125075);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Horno corregido", exact: true })).toBeVisible();
});

test("rechazo del servidor conserva edición abierta y no muestra éxito", async ({ page }) => {
  await page.route("**/api/equipment/**", route => route.fulfill(route.request().method() === "PUT"
    ? { status: 403, json: { error: { message: "Edición denegada" } } }
    : { json: { data: route.request().url().includes("analytics") ? { analytics: null } : equipment() } }));
  await page.goto(url);
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Guardar Equipo" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByLabel("Nombre del Equipo", { exact: false })).toHaveValue("Horno original");
});

test("alta sigue enviando POST con centavos precisos", async ({ page }) => {
  let body: Record<string, unknown> | undefined;
  await page.route("**/api/equipment", route => { expect(route.request().method()).toBe("POST"); body = route.request().postDataJSON(); return route.fulfill({ status: 201, json: { data: { id: "new-equipment" } } }); });
  await page.goto(url + "?create");
  await page.getByLabel("Nombre del Equipo", { exact: false }).fill("Nuevo horno");
  await page.getByLabel("Código de Equipo", { exact: false }).fill("HOR-2");
  await page.getByLabel("Tipo", { exact: false }).click();
  await page.getByRole("option", { name: "Horno", exact: true }).click();
  await page.getByLabel("Precio", { exact: false }).fill("1250.75");
  await page.getByRole("button", { name: "Guardar Equipo" }).click();
  await expect(page).toHaveTitle("Creado"); expect(body?.purchasePrice).toBe(125075);
});

test("edición conserva precio cero y permite borrar la fecha opcional", async ({ page }) => {
  let row = { ...equipment(), purchasePrice: 0 };
  await page.route("**/api/equipment/**", async route => {
    if (route.request().url().includes("analytics")) return route.fulfill({ json: { data: { analytics: null } } });
    if (route.request().method() === "PUT") row = { ...row, ...route.request().postDataJSON() };
    await route.fulfill({ json: { data: row } });
  });
  await page.goto(url);
  await page.getByRole("button", { name: "Editar", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Precio", { exact: false })).toHaveValue("0");
  await dialog.getByLabel("Próximo Mantenimiento", { exact: true }).fill("");
  await dialog.getByRole("button", { name: "Guardar Equipo" }).click();
  await expect(dialog).toHaveCount(0);
  expect(row.purchasePrice).toBe(0); expect(row.nextMaintenanceDate).toBeNull();
});

test("programa mantenimiento interno sin proveedor ni duración simulada", async ({ page }) => {
  let body: Record<string, unknown> | undefined;
  const id = "33333333-3333-4333-8333-333333333333";
  await page.route("**/api/equipment", route => route.fulfill({ json: { data: [{ id, name: "Horno", equipmentCode: "HOR-1" }] } }));
  await page.route("**/api/equipment/providers", route => route.fulfill({ json: { data: [] } }));
  await page.route("**/api/equipment/maintenance", route => {
    body = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { data: { id: "order", ...body } } });
  });
  await page.goto(url + "?maintenance");
  await page.getByLabel("Equipo", { exact: false }).click();
  await page.getByRole("option", { name: "Horno (HOR-1)", exact: true }).click();
  await page.getByLabel("Descripción del Trabajo", { exact: false }).fill("Revisión interna");
  await page.getByRole("button", { name: "Programar Mantenimiento", exact: true }).click();
  await expect(page).toHaveTitle("Programado");
  expect(body?.equipmentId).toBe(id);
  expect(body).not.toHaveProperty("providerId");
  expect(body).not.toHaveProperty("estimatedDuration");
  expect(body).not.toHaveProperty("isScheduled");
});
