import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', testMatch: /assignment-(stats|navigation|pagination)\.spec\.ts|pnl-net-base\.spec\.ts/,
  outputDir: '.tmp/seed-audit-playwright', workers: 1, fullyParallel: false,
  timeout: 60_000, expect: { timeout: 15_000 }, reporter: 'list',
  use: { headless: true, storageState: { cookies: [], origins: [] } },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
