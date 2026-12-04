import { defineConfig, devices } from "@playwright/test";

// Dedicated fixture owns its disposable database, server and anonymous contexts.
// Never inherit the general suite's admin setup or PLAYWRIGHT_TEST_BASE_URL.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /faltantes-.*\.spec\.ts/,
  outputDir: ".tmp/faltantes-playwright",
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: "list",
  use: { headless: true, storageState: { cookies: [], origins: [] }, trace: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
