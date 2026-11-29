import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

/**
 * Harness de navegador real (Chromium + Tailwind v4 + React 19) para los 11 paneles
 * de Puertas 6 y 7, sin depender de la base de datos operativa.
 */
export async function startPuertas67BrowserServer() {
  const fromVitest = createRequire(require.resolve("vitest/package.json"));
  const { createServer } = await import(pathToFileURL(fromVitest.resolve("vite")).href);
  const root = path.resolve(__dirname, "../..").replace(/\\/g, "/");
  const fromTailwind = createRequire(require.resolve("@tailwindcss/postcss"));
  const css = readFileSync(path.join(root, "app/globals.css"), "utf8").replace(
    '@import "tailwindcss";',
    [
      '@import "tailwindcss" source(none);',
      '@source "../components/finance";',
      '@source "../components/operations";',
      '@source "../components/equipment";',
      '@source "../components/compliance";',
      '@source "../components/ui";',
    ].join("\n"),
  );
  const styles = (
    await fromTailwind("postcss")([fromTailwind("@tailwindcss/postcss")()]).process(css, {
      from: path.join(root, "app/globals.css"),
    })
  ).css;

  const virtual: Record<string, string> = {
    "\0p67-style.css": styles,
    "\0p67-entry": `
      import '/p67-style.css';
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { PnlFrozenPanel } from '@/components/finance/pnl-frozen-panel';
      import { PnlCostCenterPanel } from '@/components/finance/pnl-cost-center-panel';
      import { EconomicIndicatorsPanel } from '@/components/finance/economic-indicators-panel';
      import { PaymentRequestsPanel } from '@/components/finance/payment-requests-panel';
      import { ChannelImportsPanel } from '@/components/finance/channel-imports-panel';
      import { ShiftHandoffsPanel } from '@/components/operations/shift-handoffs-panel';
      import { OilMeasurementsPanel } from '@/components/operations/oil-measurements-panel';
      import { DeliveryAvailabilityPanel } from '@/components/operations/delivery-availability-panel';
      import { MaintenanceSchedulesPanel } from '@/components/equipment/maintenance-schedules-panel';
      import { EquipmentMaintenanceAnalyticsCard } from '@/components/equipment/equipment-maintenance-analytics-card';
      import { CorrectivePlanLifecyclePanel } from '@/components/compliance/corrective-plan-lifecycle-panel';

      const h = React.createElement;
      const view = new URLSearchParams(location.search).get('view') || 'finance';
      const branchId = '20000000-0000-4000-8000-000000000001';
      const branches = [{ id: branchId, name: 'Sucursal Condesa' }];
      const dateRange = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-29T00:00:00Z') };

      const content = view === 'finance'
        ? h('main', { className: 'mx-auto max-w-6xl p-6 space-y-6' },
            h(PnlCostCenterPanel, { branchId, dateRange }),
            h(PnlFrozenPanel, null),
            h(EconomicIndicatorsPanel, null),
            h(PaymentRequestsPanel, { branchId }),
            h(ChannelImportsPanel, { branches }),
          )
        : h('main', { className: 'mx-auto max-w-6xl p-6 space-y-6' },
            h(ShiftHandoffsPanel, { branchId }),
            h(OilMeasurementsPanel, { branchId }),
            h(DeliveryAvailabilityPanel, { branchId }),
            h(MaintenanceSchedulesPanel, null),
            h(EquipmentMaintenanceAnalyticsCard, { equipmentId: '30000000-0000-4000-8000-000000000001' }),
            h(CorrectivePlanLifecyclePanel, null),
          );

      createRoot(document.getElementById('root')).render(content);
    `,
  };

  const server = await createServer({
    configFile: false,
    root,
    cacheDir: path.join(root, ".tmp", "puertas67-vite"),
    esbuild: { jsx: "automatic" },
    css: { postcss: { plugins: [] } },
    resolve: { dedupe: ["react", "react-dom"], alias: [{ find: "@", replacement: root }] },
    optimizeDeps: {
      entries: [],
      include: [
        "react",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "lucide-react",
        "class-variance-authority",
        "clsx",
        "tailwind-merge",
      ],
    },
    server: {
      host: "127.0.0.1",
      port: 0,
      watch: { ignored: ["**/.next/**", "**/.tmp/**", "**/test-results/**"] },
    },
    plugins: [
      {
        name: "puertas67-browser",
        enforce: "pre",
        resolveId(id: string) {
          if (Object.hasOwn(virtual, id)) return id;
          if (id === "/p67-entry.tsx") return "\0p67-entry";
          if (id === "/p67-style.css") return "\0p67-style.css";
        },
        load: (id: string) => virtual[id],
        configureServer(dev: { middlewares: { use: (handler: unknown) => void } }) {
          dev.middlewares.use(
            (
              req: { url: string },
              res: { setHeader: (k: string, v: string) => void; end: (b: string) => void },
              next: () => void,
            ) => {
              if (new URL(req.url, "http://localhost").pathname !== "/") return next();
              res.setHeader("Content-Type", "text/html");
              res.end(
                '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Puertas 6-7 E2E</title></head><body><div id="root"></div><script type="module" src="/p67-entry.tsx"></script></body></html>',
              );
            },
          );
        },
      },
    ],
  });

  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return { server, url: `http://127.0.0.1:${port}` };
}
