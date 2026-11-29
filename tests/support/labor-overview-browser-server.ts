import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

/** Real overview controls/CSS; synthetic employees and intercepted HTTP, no database. */
export async function startLaborOverviewBrowserServer() {
  const fromVitest = createRequire(require.resolve('vitest/package.json'));
  const { createServer } = await import(pathToFileURL(fromVitest.resolve('vite')).href);
  const root = path.resolve(__dirname, '../..').replace(/\\/g, '/');
  const fromTailwind = createRequire(require.resolve('@tailwindcss/postcss'));
  const css = readFileSync(path.join(root, 'app/globals.css'), 'utf8').replace('@import "tailwindcss";',
    '@import "tailwindcss" source(none);\n@source "../components/labor";\n@source "../components/ui";\n@source "../app/dashboard/labor/page.tsx";');
  const styles = (await fromTailwind('postcss')([fromTailwind('@tailwindcss/postcss')()])
    .process(css, { from: path.join(root, 'app/globals.css') })).css;
  const virtual: Record<string, string> = {
    '\0labor-style.css': styles,
    '\0labor-link': `import React from 'react'; export default React.forwardRef(({children,...props},ref)=>React.createElement('a',{...props,ref},children));`,
    '\0labor-navigation': `export const useRouter=()=>({refresh:()=>window.dispatchEvent(new Event('labor-refresh'))});`,
    '\0labor-entry': `import '/labor-style.css'; import React from 'react'; import {createRoot} from 'react-dom/client';
      import {Toaster} from 'sonner';
      import {EmergencyDepartureDialog} from '@/components/labor/emergency-departure-dialog';
      import {LaborQuickActionDrawer} from '@/components/labor/labor-quick-action-drawer';
      const h=React.createElement; const params=new URLSearchParams(location.search);
      document.documentElement.classList.toggle('dark',params.has('dark'));
      const branch='20000000-0000-4000-8000-000000000001';
      const employees=[{id:'employee-a',name:'Ana Martínez',branchId:branch},{id:'employee-b',name:'Pedro Sánchez',branchId:branch}];
      const row=(id)=>({id,kind:'approval',label:'Ajuste de jornada '+id,detail:'Revisión solicitada',employeeName:'Ana Martínez',createdAt:new Date().toISOString()});
      createRoot(document.getElementById('root')).render(h(React.Fragment,null,
        h('main',{className:'mx-auto max-w-5xl p-4 space-y-4'},h('h1',{className:'text-2xl font-bold'},'Gestión de Personal'),
          h(EmergencyDepartureDialog,{employees:params.has('empty')?[]:employees,branchId:params.has('all')?'':branch}),
          h(LaborQuickActionDrawer,{counts:{approvals:4,swaps:0,leaves:0,incidents:0},items:{approvals:[row('a'),row('b'),row('c')],swaps:[],leaves:[]}})),h(Toaster)));
    `,
  };
  const server = await createServer({ configFile: false, root, cacheDir: path.join(root, '.tmp', 'labor-overview-vite'),
    esbuild: { jsx: 'automatic' }, css: { postcss: { plugins: [] } },
    resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: '@', replacement: root }] },
    optimizeDeps: { entries: [], include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
      'sonner', 'date-fns', 'date-fns/locale', 'lucide-react', 'radix-ui', '@radix-ui/react-label', '@radix-ui/react-slot',
      '@radix-ui/react-dialog', '@radix-ui/react-select', 'class-variance-authority', 'clsx', 'tailwind-merge'] },
    server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/.next/**', '**/.tmp/**', '**/test-results/**'] } },
    plugins: [{ name: 'labor-overview-browser', enforce: 'pre',
      resolveId(id: string) {
        if (Object.hasOwn(virtual, id)) return id;
        if (id === '/labor-entry.tsx') return '\0labor-entry';
        if (id === '/labor-style.css') return '\0labor-style.css';
        if (id === 'next/link') return '\0labor-link';
        if (id === 'next/navigation') return '\0labor-navigation';
      },
      load: (id: string) => virtual[id],
      configureServer(dev: { middlewares: { use: (handler: unknown) => void } }) {
        dev.middlewares.use((req: { url: string }, res: { setHeader: (key: string, value: string) => void; end: (body: string) => void }, next: () => void) => {
          if (new URL(req.url, 'http://localhost').pathname !== '/') return next();
          res.setHeader('Content-Type', 'text/html');
          res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>Personal · escenario sintético</title></head><body><div id="root"></div><script type="module" src="/labor-entry.tsx"></script></body></html>');
        });
      },
    }],
  });
  await server.listen();
  return { server, url: `http://127.0.0.1:${server.httpServer.address().port}` };
}
