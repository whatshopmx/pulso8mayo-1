import { defineConfig, devices } from "@playwright/test";

// Harness de navegador controlado para los 11 paneles UI de Puertas 6 y 7.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /puertas67-panels\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  expect: { timeout: 15000 },
  reporter: "list",
  use: { ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
});
