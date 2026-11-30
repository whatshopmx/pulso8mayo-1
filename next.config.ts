import type { NextConfig } from "next";
import createNextIntlPlugin from 'next-intl/plugin';

const nextConfig: NextConfig = {
  ...(process.env.PULSO_REPORT_BROWSER_TEST === '1' ? {
    distDir: '.tmp/next-report-browser',
    typescript: { tsconfigPath: '.tmp/report-browser-tsconfig.json' },
  } : {}),
  // Recorridos de navegador contra un Next de producción sin pisar `.next`, que
  // el `next dev` del desarrollador tiene abierto. Mismo patrón que el anterior.
  ...(process.env.PULSO_POS_BROWSER_TEST === '1' ? {
    distDir: '.tmp/next-pos-browser',
  } : {}),
  // `ws` necesita require nativo para sus addons opcionales. Al empaquetarlo,
  // Webpack sustituía bufferutil ausente por {}, rompiendo las conexiones Neon.
  // Drizzle detecta Pool con instanceof: conservar una única identidad del
  // constructor también al reutilizar el pool global entre bundles de Next.
  serverExternalPackages: ["ws", "@neondatabase/serverless"],
  // Avoid tracing non-runtime repo artifacts (drizzle snapshots, task evidence,
  // docs, tests, raw TS sources, and dev-only packages) into serverless bundles
  // such as Netlify's `___netlify-server-handler` (AWS Lambda 250 MB unzipped limit).
  outputFileTracingExcludes: {
    '*': [
      './drizzle/**/*',
      './tasks/**/*',
      './scripts/**/*',
      './docs/**/*',
      './audits/**/*',
      './plans/**/*',
      './handoffs/**/*',
      './scratch/**/*',
      './playwright-report/**/*',
      './test-results/**/*',
      './tests/e2e/**/*',
      './tests/integration/**/*',
      './tests/unit/**/*',
      './app/**/*.ts',
      './app/**/*.tsx',
      './components/**/*',
      './lib/**/*.ts',
      './lib/**/*.tsx',
      './hooks/**/*',
      './.git/**/*',
      './.github/**/*',
      './.agents/**/*',
      './.claude/**/*',
      './.codex/**/*',
      './.opencode/**/*',
      './.codegraph/**/*',
      './.tmp/**/*',
      './.worktrees/**/*',
      './.next/cache/**/*',
      './.next/server/**/*.map',
      './tsconfig.tsbuildinfo',
      './pnpm-lock.yaml',
      './*.md',
      './*.txt',
      './*.log',
      './*.html',
      './*.png',
      './*.ts',
      './node_modules/@swc/**/*',
      './node_modules/@esbuild/**/*',
      './node_modules/esbuild/**/*',
      './node_modules/typescript/**/*',
      './node_modules/playwright/**/*',
      './node_modules/playwright-core/**/*',
      './node_modules/@playwright/**/*',
      './node_modules/@electric-sql/pglite/**/*',
      './node_modules/vitest/**/*',
      './node_modules/eslint/**/*',
    ],
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '2mb',
    },
    // Turbopack emits ~157 MB of `.js.map` files under `.next/server/chunks/`
    // by default, which bloats serverless function bundles past Lambda's 250 MB limit.
    turbopackSourceMaps: false,
    serverSourceMaps: false,
    // Turbopack trae su propio almacén de certificados. Detrás de un proxy que
    // intercepta TLS (antivirus corporativo, red de empresa) el build muere con
    // `Failed to fetch \`Geist\` from Google Fonts` aunque la red esté bien —
    // `curl` sí llega porque usa los certificados del sistema. Esto le dice a
    // Turbopack que use esos mismos. Sin proxy de por medio no cambia nada.
    turbopackUseSystemTlsCerts: true,
  },
  async redirects() {
    return [
      {
        source: '/dashboard/analytics',
        destination: '/dashboard/branches',
        permanent: true,
      },
      {
        source: '/dashboard/analytics/branches',
        destination: '/dashboard/branches',
        permanent: true,
      },
      {
        source: '/dashboard/analytics/incidents',
        destination: '/dashboard/exceptions',
        permanent: true,
      },
      {
        source: '/dashboard/analytics/trends',
        destination: '/dashboard/branches',
        permanent: true,
      },
      {
        source: '/dashboard/analytics/kpi-builder',
        destination: '/dashboard/branches',
        permanent: true,
      },
    ];
  },
};

const withNextIntl = createNextIntlPlugin('./i18n/config.ts');

export default withNextIntl(nextConfig);
