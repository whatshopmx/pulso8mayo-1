import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Real components and compiled CSS; HTTP fixtures stay in the browser tests. */
export async function startAssignmentBrowserServer() {
  const fromVitest = createRequire(require.resolve('vitest/package.json'));
  const { createServer } = await import(pathToFileURL(fromVitest.resolve('vite')).href);
  const root = path.resolve(__dirname, '../..').replace(/\\/g, '/');
  const chunks = ['.next/static/chunks', '.next/dev/static/chunks', '.tmp/next-pos-browser/static/chunks']
    .map(dir => path.join(root, dir)).find(dir => existsSync(dir) && readdirSync(dir).some(file => file.endsWith('.css')));
  if (!chunks) throw new Error('Genera el CSS de la aplicación antes del harness de navegador.');
  const css = readdirSync(chunks).filter(file => file.endsWith('.css'));
  const styles = css.map(file => readFileSync(path.join(chunks, file), 'utf8')).join('\n');
  const virtual: Record<string, string> = {
    '\0assignment-style.css': styles,
    '\0assignment-router': 'export const useRouter=()=>({push:(url)=>history.pushState({},"",url),back:()=>history.back()}); export const useParams=()=>({id:"execution-a"});',
    '\0assignment-link': 'import React from "react"; export default function Link({href,children,...props}) {return React.createElement("a",{href,...props},children)}',
    '\0assignment-entry.tsx': `import '/assignment-style.css'; import React from 'react'; import {createRoot} from 'react-dom/client';
      import {AssignmentStats} from '@/components/assignments/assignment-stats';
      import Page from '@/app/dashboard/my-tasks/page';
      import ReviewPage from '@/app/dashboard/workflows/review/[id]/page';
      import {PnlBranchTable} from '@/components/finance/pnl-branch-table';
      const query=new URLSearchParams(location.search);
      createRoot(document.getElementById('root')).render(query.has('pnl') ? React.createElement(PnlBranchTable) : query.has('review') ? React.createElement(ReviewPage) : query.has('tasks') ? React.createElement(Page) : React.createElement('main',{className:'p-6'},React.createElement(AssignmentStats)));`,
  };
  const server = await createServer({ configFile: false, root, appType: 'custom',
    cacheDir: path.join(root, '.tmp', `assignment-vite-${process.pid}`),
    esbuild: { jsx: 'automatic' }, css: { postcss: { plugins: [] } },
    resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: '@', replacement: root }] },
    optimizeDeps: { entries: [], noDiscovery: true, include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime',
      'lucide-react', 'sonner', 'date-fns', 'date-fns/locale', '@radix-ui/react-dialog', '@radix-ui/react-label',
      '@radix-ui/react-select', '@radix-ui/react-slot', '@radix-ui/react-tabs', '@radix-ui/react-tooltip',
      'class-variance-authority', 'clsx', 'radix-ui', 'tailwind-merge'] },
    plugins: [{ name: 'assignment-harness', enforce: 'pre',
      resolveId(id: string) {
        if (id === 'next/navigation') return '\0assignment-router';
        if (id === 'next/link') return '\0assignment-link';
        if (id in virtual) return id;
        const key = '\0' + id.replace(/^\//, '');
        return key in virtual ? key : undefined;
      },
      load(id: string) { return virtual[id]; },
      configureServer(dev: { middlewares: { use: (handler: unknown) => void } }) {
        dev.middlewares.use((req: { url?: string }, res: { setHeader: (key: string, value: string) => void; end: (text: string) => void }, next: () => void) => {
          if (req.url?.split('?')[0] !== '/') return next();
          res.setHeader('Content-Type', 'text/html');
          res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Asignaciones de prueba</title></head><body><div id="root"></div><script type="module" src="/assignment-entry.tsx"></script></body></html>');
        });
      },
    }],
    server: { host: '127.0.0.1', port: 0, watch: null },
  });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0] as string };
}
