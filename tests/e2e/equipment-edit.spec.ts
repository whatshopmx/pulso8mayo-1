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
    import MaintenancePage from '@/app/dashboard/equipment/maintenance/page';
    import InventoryPage from '@/app/dashboard/equipment/page';
    import {EquipmentAlerts} from '@/components/equipment/equipment-alerts';
    import {MaintenanceCalendar} from '@/components/equipment/maintenance-calendar';
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
    const params=Promise.resolve({id:'equipment-1'});
    function CalendarFixture(){const [branch,setBranch]=React.useState('ALL');return React.createElement(React.Fragment,null,React.createElement('button',{onClick:()=>setBranch('branch-2')},'Cambiar sucursal'),React.createElement(MaintenanceCalendar,{branchId:branch}));}
    const view = location.search.includes('inventory') ? React.createElement(InventoryPage) : location.search.includes('calendar') ? React.createElement(CalendarFixture) : location.search.includes('alerts') ? React.createElement(EquipmentAlerts,{branchId:'ALL'}) : location.search.includes('close-page') ? React.createElement(MaintenancePage) : location.search.includes('maintenance')
      ? React.createElement(MaintenanceForm,{onSuccess:()=>document.title='Programado'}) : location.search.includes('create')
      ? React.createElement(EquipmentForm,{onSuccess:()=>document.title='Creado'}) : React.createElement(Detail,{params});
    createRoot(document.getElementById('root')).render(React.createElement(QueryClientProvider,{client:new QueryClient()},view));`;
  const instance = await createServer({ configFile: false, root, appType: "custom",
    cacheDir: path.join(root, ".tmp/equipment-browser-vite"),
    esbuild: { jsx: "automatic" }, css: { postcss: { plugins: [] } },
    resolve: { alias: { "@": root }, dedupe: ["react", "react-dom"] },
    optimizeDeps: { entries: [], noDiscovery: true, include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
      "react-hook-form", "@hookform/resolvers/zod", "zod", "date-fns", "date-fns/locale", "react-day-picker", "@tanstack/react-query",
      "lucide-react", "radix-ui", "@radix-ui/react-slot", "@radix-ui/react-dialog", "@radix-ui/react-select", "@radix-ui/react-label",
      "@radix-ui/react-popover", "@radix-ui/react-tabs", "@radix-ui/react-switch", "class-variance-authority", "clsx", "tailwind-merge"] },
    plugins: [{ name: "equipment-fixture", enforce: "pre",
      resolveId(id: string) {
        if (id === "/entry.tsx") return "\0equipment-entry.tsx";
        if (id === "next/navigation") return "\0router";
        if (id === "next/link") return "\0next-link";
        if (id === "@/lib/auth-client" || /\/lib\/auth-client(?:\.ts)?$/.test(id)) return "\0auth-fixture";
        if (id === "@/lib/branch-context" || /\/lib\/branch-context(?:\.tsx)?$/.test(id)) return "\0branch-fixture";
        if (id === "@/hooks/use-tenant" || id.endsWith("/hooks/use-tenant") || id.endsWith("/hooks/use-tenant.ts")) return "\0tenant";
      },
      load(id: string) {
        if (id === "\0equipment-entry.tsx") return entry;
        if (id === "\0next-link") return "import React from 'react'; export default function Link({children,href,...props}){return React.createElement('a',{href,...props},children)}";
        if (id === "\0auth-fixture") return "export const authClient={useSession:()=>({data:{user:{id:'actor',role:globalThis.__equipmentRole??'ADMIN'}}})};";
        if (id === "\0branch-fixture") return "export const useBranch=()=>({selectedBranchId:'ALL'});";
        if (id === "\0router") return "export const useRouter=()=>({push:()=>{}}); export const usePathname=()=>'/dashboard/equipment'; export const useSearchParams=()=>new URLSearchParams(); export const useParams=()=>({});";
        if (id === "\0tenant") return "export const useTenant=()=>({tenant:{id:'company',userId:'actor',branchId:null},isLoading:false});";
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

test("programa, cierra y recarga con historial y recurrencias actualizados", async ({ page }) => {
  const equipmentId = "33333333-3333-4333-8333-333333333333";
  const orderId = "44444444-4444-4444-8444-444444444444";
  let rows: Array<Record<string, unknown>> = [];
  let scheduleReads = 0;
  let closeBody: Record<string, unknown> | undefined;
  await page.route("**/api/equipment", route => route.fulfill({ json: { data: [{ id: equipmentId, name: "Horno", equipmentCode: "HOR-1" }] } }));
  await page.route("**/api/equipment/providers", route => route.fulfill({ json: { data: [] } }));
  await page.route("**/api/equipment/maintenance/schedules", route => { scheduleReads++; return route.fulfill({ json: { data: { schedules: [] } } }); });
  await page.route("**/api/equipment/maintenance", route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      rows = [{ id: orderId, ...body, status: "SCHEDULED", equipmentName: "Horno" }];
      return route.fulfill({ status: 201, json: { data: rows[0] } });
    }
    return route.fulfill({ json: rows });
  });
  await page.route(`**/api/equipment/${equipmentId}/maintenance`, route => {
    closeBody = route.request().postDataJSON();
    rows = rows.map(row => ({ ...row, ...closeBody, status: "COMPLETED", completedDate: new Date().toISOString() }));
    return route.fulfill({ json: { data: rows[0] } });
  });
  await page.goto(url + "?close-page");
  await page.getByRole("button", { name: "Nuevo Mantenimiento", exact: true }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Equipo", { exact: false }).click();
  await page.getByRole("option", { name: "Horno (HOR-1)", exact: true }).click();
  await create.getByLabel("Descripción del Trabajo", { exact: false }).fill("Revisión completa");
  await create.getByLabel("Duración estimada", { exact: false }).fill("90");
  await create.getByRole("button", { name: "Programar Mantenimiento", exact: true }).click();
  await page.getByRole("button", { name: "Cerrar mantenimiento de Horno" }).click();
  const close = page.getByRole("dialog");
  await expect(close.getByRole("button", { name: "Confirmar cierre" })).toBeDisabled();
  await close.getByLabel("Trabajo realizado", { exact: true }).fill("Revisión terminada");
  await close.getByLabel("Refacciones ($)", { exact: true }).fill("1250.75");
  await close.getByLabel("Mano de obra ($)", { exact: true }).fill("0");
  await close.getByLabel("Duración real", { exact: false }).fill("30");
  await close.getByLabel("Indisponibilidad real", { exact: false }).fill("0");
  await close.getByRole("button", { name: "Confirmar cierre" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Completado", { exact: true })).toBeVisible();
  expect(closeBody).toMatchObject({ maintenanceId: orderId, partsCost: 125075, laborCost: 0, actualDurationMinutes: 30, downtimeMinutes: 0 });
  await expect(page.getByText("Estimación: 90", { exact: true })).toBeVisible();
  await expect(page.getByText("Intervención: 30", { exact: true })).toBeVisible();
  await expect(page.getByText("Indisponibilidad: 0", { exact: true })).toBeVisible();
  await expect.poll(() => scheduleReads).toBeGreaterThanOrEqual(2);
  await page.reload();
  await expect(page.getByText("Completado", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cerrar mantenimiento de Horno" })).toHaveCount(0);
});

test("un conflicto de cierre permanece visible y no completa la orden", async ({ page }) => {
  await page.route("**/api/equipment/maintenance/schedules", route => route.fulfill({ json: { data: { schedules: [] } } }));
  await page.route("**/api/equipment/maintenance", route => route.fulfill({ json: [{ id: "order", equipmentId: "equipment-1", equipmentName: "Horno", status: "SCHEDULED", maintenanceType: "PREVENTIVE", description: "Revisión", scheduledDate: "2027-01-15T12:00:00Z" }] }));
  await page.route("**/api/equipment/equipment-1/maintenance", route => route.fulfill({ status: 409, json: { error: { message: "La orden ya cambió" } } }));
  await page.goto(url + "?close-page");
  await page.getByRole("button", { name: "Cerrar mantenimiento de Horno" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Trabajo realizado", { exact: true }).fill("Intento de cierre");
  await dialog.getByRole("button", { name: "Confirmar cierre" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("La orden ya cambió");
  await expect(dialog).toBeVisible();
});

test("reconoce y resuelve alertas persistidas tras recargar", async ({ page }) => {
  const alert = { id: "33333333-3333-4333-8333-333333333333", title: "Revisar horno", alertType: "MAINTENANCE_DUE", severity: "HIGH", status: "ACTIVE", equipment: { name: "Horno" } };
  await page.route("**/api/equipment/alerts?*", route => route.fulfill({ json: { data: { scope: { kind: "ALL" }, canWrite: true, alerts: alert.status === "RESOLVED" ? [] : [alert] } } }));
  await page.route("**/api/equipment/alerts/*?*", route => {
    const body = route.request().postDataJSON();
    alert.status = body.action === "ACKNOWLEDGE" ? "ACKNOWLEDGED" : "RESOLVED";
    return route.fulfill({ json: { data: alert } });
  });
  await page.goto(url + "?alerts");
  await page.getByRole("button", { name: "Reconocer", exact: true }).click();
  await expect(page.getByText("Reconocida", { exact: true })).toBeVisible();
  await page.reload(); await expect(page.getByText("Reconocida", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Resolver", exact: true }).click();
  await page.getByLabel("Resolución", { exact: true }).fill("Equipo revisado");
  await page.getByRole("button", { name: "Confirmar resolución" }).click();
  await expect(page.getByText("No hay alertas activas ni reconocidas en este alcance.")).toBeVisible();
  await page.reload(); await expect(page.getByRole("button", { name: "Resolver", exact: true })).toHaveCount(0);
});

test("un fallo de carga no se presenta como ausencia de alertas", async ({ page }) => {
  await page.route("**/api/equipment/alerts?*", route => route.fulfill({ status: 500, json: { error: { message: "Falló la lectura de alertas" } } }));
  await page.goto(url + "?alerts");
  await expect(page.getByRole("alert")).toContainText("Falló la lectura de alertas");
  await expect(page.getByText("No hay alertas activas ni reconocidas en este alcance.")).toHaveCount(0);
});

test("solo lectura y alcance sin sucursal no ofrecen mutaciones", async ({ page }) => {
  let unassigned = false;
  await page.route("**/api/equipment/alerts?*", route => route.fulfill({ json: { data: { scope: { kind: unassigned ? "NONE" : "ALL" }, canWrite: false,
    alerts: [{ id: "alert", title: "Solo lectura", severity: "HIGH", alertType: "MAINTENANCE_DUE", status: "ACTIVE" }],
  } } }));
  await page.goto(url + "?alerts"); await expect(page.getByText("Solo lectura", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Resolver", exact: true })).toHaveCount(0);
  unassigned = true; await page.reload();
  await expect(page.getByText("No tienes una sucursal asignada para consultar alertas.")).toBeVisible();
});

test("registra garantía desde el expediente y conserva el historial y documentos", async ({ page }) => {
  const row = { ...equipment(), warranties: [{ id: "old", provider: "Anterior", warrantyType: "MANUFACTURER", status: "ACTIVE", startDate: "2020-01-01", endDate: "2020-12-31" }] };
  let requestKey: string | undefined;
  let attempts = 0;
  await page.route("**/api/equipment/equipment-1", route => route.fulfill({ json: { data: row } }));
  await page.route("**/api/equipment/equipment-1/maintenance/analytics", route => route.fulfill({ json: { data: { analytics: null } } }));
  await page.route("**/api/equipment/equipment-1/warranty", route => {
    const currentKey = route.request().headers()["idempotency-key"];
    if (requestKey) expect(currentKey).toBe(requestKey);
    requestKey = currentKey; attempts++;
    if (attempts === 1) {
      row.warranties.push({ id: "new", ...route.request().postDataJSON(), status: "ACTIVE" });
      return route.fulfill({ status: 200, json: {} }); // Simulate a lost confirmation after persistence.
    }
    return route.fulfill({ status: 201, json: { data: row.warranties[1] } });
  });
  await page.goto(url);
  await page.getByRole("tab", { name: "Garantías", exact: true }).click();
  await expect(page.getByText("Vencida", { exact: true })).toBeVisible();
  await expect(page.getByText("Vencida", { exact: true })).toHaveAttribute("data-variant", "destructive");
  await page.getByRole("button", { name: "Agregar Garantía" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Proveedor de la garantía").fill("Fabricante actual");
  await dialog.getByLabel("Inicio de la garantía").fill("01/01/2026");
  await dialog.getByLabel("Vencimiento de la garantía").fill("31/12/2030");
  await dialog.getByLabel("Avisar días antes").fill("0");
  await dialog.getByLabel("Documento de garantía (URL o ruta)").fill("/uploads/warranty.pdf");
  await dialog.getByRole("button", { name: "Guardar garantía" }).click();
  await expect(dialog.getByRole("alert")).toContainText("No se pudo confirmar el registro");
  await dialog.getByRole("button", { name: "Guardar garantía" }).click();
  await expect(dialog).toHaveCount(0); expect(requestKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(row.warranties).toHaveLength(2);
  // The authoritative reload preserves the selected warranty tab.
  await expect(page.getByText("Fabricante actual", { exact: true })).toBeVisible();
  await expect(page.getByText("Anterior", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Documento de garantía", exact: true })).toHaveAttribute("href", "/uploads/warranty.pdf");
  await page.reload(); await page.getByRole("tab", { name: "Garantías", exact: true }).click();
  await expect(page.getByText("Fabricante actual", { exact: true })).toBeVisible();
});

test("abre garantía aunque el navegador no exponga crypto.randomUUID", async ({page}) => {
  const errors: string[] = [];
  const keys: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(globalThis.crypto, "randomUUID", {value:undefined, configurable:true});
  });
  await page.route("**/api/equipment/equipment-1", route => route.fulfill({json:{data:equipment()}}));
  await page.route("**/api/equipment/equipment-1/maintenance/analytics", route => route.fulfill({json:{data:{analytics:null}}}));
  await page.route("**/api/equipment/equipment-1/warranty", route => {
    keys.push(route.request().headers()["idempotency-key"]);
    return route.fulfill({json:keys.length === 1 ? {} : {data:{id:"warranty"}}});
  });
  await page.goto(url);
  await page.getByRole("tab",{name:"Garantías",exact:true}).click();
  await page.getByRole("button",{name:"Agregar Garantía",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"Registrar garantía"})).toBeVisible();
  await expect(page.getByLabel("Proveedor de la garantía",{exact:true})).toBeVisible();
  const dialog=page.getByRole("dialog",{name:"Registrar garantía"});
  await dialog.getByLabel("Proveedor de la garantía",{exact:true}).fill("Fabricante");
  await dialog.getByLabel("Inicio de la garantía").fill("01/01/2026");
  await dialog.getByLabel("Vencimiento de la garantía").fill("31/12/2030");
  await dialog.getByRole("button",{name:"Guardar garantía"}).click();
  await expect(dialog.getByRole("alert")).toContainText("No se pudo confirmar el registro");
  await dialog.getByRole("button",{name:"Guardar garantía"}).click();
  await expect(dialog).toHaveCount(0);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  expect(keys[1]).toBe(keys[0]);
  expect(errors).toEqual([]);
});


test("solo lectura no ofrece editar, dar de baja ni agregar garantía", async ({ page }) => {
  await page.addInitScript(() => { (window as unknown as { __equipmentRole: string }).__equipmentRole = "READONLY"; });
  await page.route("**/api/equipment/equipment-1", route => route.fulfill({ json: { data: equipment() } }));
  await page.route("**/api/equipment/equipment-1/maintenance/analytics", route => route.fulfill({ json: { data: { analytics: null } } }));
  await page.goto(url);
  await expect(page.getByRole("heading", { name: "Horno original", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Dar de Baja" })).toHaveCount(0);
  await page.getByRole("tab", { name: "Garantías", exact: true }).click();
  await expect(page.getByRole("button", { name: "Agregar Garantía" })).toHaveCount(0);
  await expect(page.getByText("No hay garantías registradas")).toBeVisible();
});

test("calendario consulta el mes lejano visible y distingue un error", async ({page}) => {
  const periods: string[] = [];
  await page.route('**/api/equipment/maintenance/upcoming?**', async route => {
    periods.push(new URL(route.request().url()).searchParams.get('start')!);
    await route.fulfill({json:{data:[]}});
  });
  await page.goto(url+'?calendar');
  await expect(page.getByText('No hay mantenimientos programados')).toBeVisible();
  for(let i=0;i<4;i++) await page.getByRole('button',{name:'Mes siguiente',exact:true}).click();
  await expect.poll(()=>new Set(periods).size).toBeGreaterThanOrEqual(4);
  expect(periods.at(-1)).not.toBe(periods[0]);
  await page.route('**/api/equipment/maintenance/upcoming?**', route=>route.fulfill({status:500,json:{error:'fallo'}}));
  await page.getByRole('button',{name:'Mes siguiente',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('No se pudo cargar');
  await expect(page.getByText('No hay mantenimientos programados')).toHaveCount(0);
});

test("calendario descarta respuestas anteriores al cambiar de sucursal", async ({page}) => {
  let release:()=>void = ()=>{};
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route('**/api/equipment/maintenance/upcoming?**', async route=>{
    const branch=new URL(route.request().url()).searchParams.get('branchId');
    if(branch==='ALL') await gate;
    await route.fulfill({status:branch==='ALL'?500:200,json:branch==='ALL'?{error:'respuesta antigua'}:{data:[]}}).catch(()=>{});
  });
  await page.goto(url+'?calendar');
  await page.getByRole('button',{name:'Cambiar sucursal'}).click();
  await expect(page.getByText('No hay mantenimientos programados')).toBeVisible();
  release();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test("historial legado conserva desconocidas las mediciones reales", async ({page}) => {
  await page.route("**/api/equipment/maintenance/schedules", route => route.fulfill({json:{data:{schedules:[]}}}));
  await page.route("**/api/equipment/maintenance", route => route.fulfill({json:[{
    id:"legacy", equipmentId:"equipment-1", equipmentName:"Horno legado", maintenanceType:"PREVENTIVE",
    status:"COMPLETED", scheduledDate:"2026-11-01T12:00:00Z", durationMinutes:90,
    estimatedDurationMinutes:null, actualDurationMinutes:null, downtimeMinutes:null,
  }]}));
  await page.goto(url+"?close-page");
  await expect(page.getByText("Intervención: Sin medición",{exact:true})).toBeVisible();
  await expect(page.getByText("Indisponibilidad: Sin medición",{exact:true})).toBeVisible();
  await expect(page.getByText("Intervención: 90",{exact:true})).toHaveCount(0);
});


test("inventario pagina en servidor y reinicia la página al buscar",async({page})=>{
  const calls:string[]=[];
  await page.route('**/api/equipment/stats**',r=>r.fulfill({json:{data:{total:27,active:27,underMaintenance:0,outOfOrder:0,critical:0,byType:{}}}}));
  await page.route('**/api/equipment?**',r=>{
    const p=new URL(r.request().url()).searchParams;calls.push(p.toString());
    const search=p.get('q'); const pageNo=Number(p.get('page'));
    const rows=search?[{...equipment(),id:'target',name:'Horno especial',equipmentCode:'EQ-26'}]:Array.from({length:pageNo===2?2:25},(_,i)=>({...equipment(),id:String((pageNo-1)*25+i),name:'Horno '+((pageNo-1)*25+i)}));
    return r.fulfill({json:{data:{items:rows,total:search?1:27,page:pageNo,pageSize:25}}});
  });
  await page.goto(url+'?inventory');
  await expect(page.getByRole('navigation',{name:'Paginación del inventario'})).toContainText('Página 1 · 27 equipos');
  await page.getByRole('button',{name:'Siguiente',exact:true}).click();
  await expect(page.getByRole('navigation',{name:'Paginación del inventario'})).toContainText('Página 2');
  await page.getByLabel('Buscar equipos',{exact:true}).fill('especial');
  await expect(page.getByText('Horno especial',{exact:true})).toBeVisible();
  await expect(page.getByRole('navigation',{name:'Paginación del inventario'})).toContainText('Página 1 · 1 equipos');
  expect(calls.some(c=>c.includes('page=2'))).toBe(true);
  expect(new URLSearchParams(calls.at(-1)).get('q')).toBe('especial');
});

test("analítica distingue desconocido, cero medido y cobertura parcial",async({page})=>{
  let measured=false;
  await page.route('**/api/equipment/equipment-1',r=>r.fulfill({json:{data:equipment()}}));
  await page.route('**/api/equipment/equipment-1/maintenance/analytics',r=>r.fulfill({json:{data:{analytics:{
    totalOrders:2,completedOrders:2,correctiveOrEmergencyCount:0,recentRecurrenceCount:0,recurrenceWindowDays:90,
    totalDowntimeMinutes:measured?0:null,downtimeMeasuredOrders:measured?1:0,unmeasuredDowntimeOrders:measured?1:2,
    totalCostCents:0,purchasePriceCents:null,costToPurchaseRatio:null,recommendation:'MAINTAIN',reasons:[],
  }}}}));
  await page.goto(url);
  await expect(page.getByText('Sin medición',{exact:true})).toBeVisible();
  measured=true;await page.reload();
  await expect(page.getByText('0 min',{exact:true})).toBeVisible();
  await expect(page.getByText('Cobertura: 1/2 órdenes. Suma parcial.',{exact:true})).toBeVisible();
});
