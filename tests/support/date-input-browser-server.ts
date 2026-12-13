import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

/** Componentes y formularios reales con APIs sintéticas; no requiere Neon. */
export async function startDateInputBrowserServer() {
  const fromVitest = createRequire(require.resolve("vitest/package.json"));
  const { createServer } = await import(pathToFileURL(fromVitest.resolve("vite")).href);
  const root = path.resolve(__dirname, "../..").replace(/\\/g, "/");
  const chunks = [".next/dev/static/chunks", ".next/static/chunks"]
    .map(dir => path.join(root, dir)).find(dir => existsSync(dir));
  const styles = chunks ? readdirSync(chunks).filter(file => file.endsWith(".css"))
    .map(file => readFileSync(path.join(chunks, file), "utf8")).join("\n") : "";
  const virtual: Record<string, string> = {
    "\0date-style.css": styles,
    "\0date-navigation": "export const useRouter=()=>({push:()=>{},back:()=>{}});",
    "\0date-link": "import React from 'react';export default function Link({children,...props}){return React.createElement('a',props,children)}",
    "\0date-session": "export const useSession=()=>({session:{user:{id:'actor',companyId:'company',role:'ADMIN'}}});",
    "\0date-entry.tsx": `import '/date-style.css';import React from 'react';import {createRoot} from 'react-dom/client';
      import {DateInput} from '@/components/ui/date-input';
      import {formatDateMX,toDisplayDate} from '@/lib/business-date';
      import Onboarding from '@/app/dashboard/employees/onboarding/new/page';
      import {ExpenseForm} from '@/components/finance/expense-form';
      import {ContractCard} from '@/components/employees/contract-card';
      function Example(){const [value,setValue]=React.useState('');const [min,setMin]=React.useState('2026-03-05');return <main>
        <form onSubmit={e=>{e.preventDefault();document.getElementById('submitted').textContent=JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))}}>
          <label htmlFor="date">Fecha</label><DateInput id="date" name="date" min={min} max="2026-03-31" value={value} onValueChange={setValue}/>
          <button type="submit">Enviar</button>
        </form><output id="submitted"/><output id="value">{value}</output>
        <button onClick={()=>setMin('2026-03-20')}>Cambiar mínimo</button>
        <button onClick={()=>setValue('')}>Limpiar</button>
        <label htmlFor="required">Obligatoria</label><DateInput id="required" required/>
        <label htmlFor="uncontrolled">Sin controlar</label><DateInput id="uncontrolled" name="uncontrolled" defaultValue="2026-03-05"/>
        <label htmlFor="datetime">Fecha y hora</label><DateInput id="datetime" name="datetime" type="datetime-local" min="2026-03-05T09:00" max="2026-03-06T18:00" defaultValue="2026-03-05T10:30"/>
        <output id="civil">{formatDateMX('2026-03-05')} / {toDisplayDate('2026-03-05').toLocaleDateString('es-MX',{day:'2-digit',month:'2-digit',year:'numeric'})}</output>
        <section id="contract"><ContractCard contract={{id:'contract',contractNumber:'TEST',contractType:'DETERMINATE',status:'ACTIVE',workRegime:'DAILY',startDate:'2026-03-05',endDate:'2026-03-06',baseSalary:10000}}/></section>
      </main>}
      createRoot(document.getElementById('root')).render(location.pathname==='/onboarding'?<Onboarding/>:location.pathname==='/expenses'?<ExpenseForm branches={[{id:'branch',name:'Centro'}]}/>:<Example/>);`,
  };
  const server = await createServer({ configFile: false, root, appType: "custom",
    cacheDir: path.join(root, ".tmp", `date-input-vite-${process.pid}`),
    esbuild: { jsx: "automatic" }, css: { postcss: { plugins: [] } },
    resolve: { dedupe: ["react", "react-dom"], alias: [
      { find: "@/hooks/use-session", replacement: "\0date-session" },
      { find: "@", replacement: root },
    ] },
    optimizeDeps: { entries: [], noDiscovery: true, include: ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
      "lucide-react", "date-fns", "date-fns/locale", "react-day-picker", "radix-ui", "sonner", "class-variance-authority", "clsx", "tailwind-merge",
      "@radix-ui/react-popover", "@radix-ui/react-dialog", "@radix-ui/react-label", "@radix-ui/react-select", "@radix-ui/react-slot", "@radix-ui/react-separator"] },
    server: { host: "127.0.0.1", port: 0, watch: null },
    plugins: [{ name: "date-input-browser", enforce: "pre", resolveId(id: string) {
      if (id === "next/navigation") return "\0date-navigation";
      if (id === "next/link") return "\0date-link";
      if (id in virtual) return id;
      const key = "\0" + id.replace(/^\//, "");
      return key in virtual ? key : undefined;
    }, load: (id: string) => id === "\0date-entry.tsx"
      ? ts.transpileModule(virtual[id], { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext } }).outputText
      : virtual[id], configureServer(dev: { middlewares: { use: (handler: unknown) => void } }) {
      dev.middlewares.use((req: { url?: string }, res: { setHeader: (key: string, value: string) => void; end: (text: string) => void }, next: () => void) => {
        const url = new URL(req.url!, "http://localhost");
        if (url.pathname.startsWith("/api/")) {
          res.setHeader("Content-Type", "application/json");
          const data = url.pathname === "/api/users" ? { users: [{ id: "employee", name: "Ana Prueba", email: "ana@example.test" }] }
            : url.pathname === "/api/branches" ? { branches: [{ id: "branch", name: "Centro" }] }
            : { data: [] };
          return res.end(JSON.stringify(data));
        }
        if (!["/", "/onboarding", "/expenses"].includes(url.pathname)) return next();
        res.setHeader("Content-Type", "text/html");
        res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="icon" href="data:,"><title>Fechas · prueba local</title></head><body><div id="root"></div><script type="module" src="/date-entry.tsx"></script></body></html>');
      });
    } }],
  });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0] as string };
}
