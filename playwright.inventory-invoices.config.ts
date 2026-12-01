import { defineConfig, devices } from "@playwright/test";

// Real invoice UI with synthetic HTTP responses; no operational database or login.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "inventory-invoice-separation.spec.ts",
  workers: 1,
  fullyParallel: false,
  timeout: 120000,
  expect: { timeout: 20000 },
  reporter: "list",
  use: { ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
});
