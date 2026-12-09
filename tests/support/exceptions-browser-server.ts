import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import path from "node:path";

/** Real exception UI and freshly compiled styles; synthetic HTTP data, no shared DB. */
export async function startExceptionsBrowserServer() {
  const fromVitest = createRequire(require.resolve("vitest/package.json"));
  const { createServer } = await import(pathToFileURL(fromVitest.resolve("vite")).href);
  const root = path.resolve(__dirname, "../..").replace(/\\/g, "/");
  const styles = execFileSync(process.execPath, ["-e", `
    const fs=require('fs');const {createRequire}=require('module');
    const r=createRequire(require.resolve('@tailwindcss/postcss'));
    const css=fs.readFileSync('app/globals.css','utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none); @source "../components/ui"; @source "../components/shared"; @source "../components/exceptions"; @source "./dashboard/exceptions";');
    r('postcss')([r('@tailwindcss/postcss')()]).process(css,{from:'app/globals.css'}).then(x=>process.stdout.write(x.css));
  `], { cwd: root, encoding: "utf8", timeout: 90_000, maxBuffer: 12 * 1024 * 1024 });
  const virtual: Record<string, string> = {
    "\0exceptions-style.css": styles,
    "\0exceptions-link": `import React from 'react'; export default React.forwardRef(({href,children,...props},ref)=>React.createElement('a',{...props,href,ref},children));`,
    "\0exceptions-session": `export const useSession=()=>({session:{user:{id:'admin',role:'ADMIN',name:'Admin'}}});`,
    "\0exceptions-entry.tsx": `import '/exceptions-style.css'; import React from 'react';import {createRoot} from 'react-dom/client';
      import Page from '@/app/dashboard/exceptions/page';import {Toaster} from '@/components/ui/toast';
      createRoot(document.getElementById('root')).render(React.createElement(React.Fragment,null,React.createElement(Page),React.createElement(Toaster)));`,
  };
  const server = await createServer({
    configFile: false, root, appType: "custom", cacheDir: path.join(root, ".tmp", "exceptions-vite"),
    esbuild: { jsx: "automatic" }, css: { postcss: { plugins: [] } },
    resolve: { dedupe: ["react", "react-dom"], alias: [{ find: "@", replacement: root }] },
    optimizeDeps: { entries: [], noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime",
      "lucide-react", "sonner", "date-fns", "date-fns/locale", "@radix-ui/react-dialog", "@radix-ui/react-label",
      "@radix-ui/react-select", "@radix-ui/react-slot", "class-variance-authority", "clsx", "tailwind-merge", "radix-ui"] },
    plugins: [{ name: "exceptions-browser", enforce: "pre",
      resolveId(id: string) {
        if (id === "next/link") return "\0exceptions-link";
        if (id.endsWith("/hooks/use-session")) return "\0exceptions-session";
        if (id in virtual) return id;
        const key = "\0" + id.replace(/^\//, "");
        return key in virtual ? key : undefined;
      },
      load: (id: string) => virtual[id],
      configureServer(dev: { middlewares: { use: (handler: unknown) => void } }) {
        dev.middlewares.use((req: { url?: string }, res: { setHeader: (key: string, value: string) => void; end: (body: string) => void }, next: () => void) => {
          if (req.url?.split("?")[0] !== "/") return next();
          res.setHeader("Content-Type", "text/html");
          res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Excepciones: escenario de prueba</title></head><body class="bg-background text-foreground"><div id="root"></div><script type="module" src="/exceptions-entry.tsx"></script></body></html>');
        });
      },
    }],
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0] as string };
}
