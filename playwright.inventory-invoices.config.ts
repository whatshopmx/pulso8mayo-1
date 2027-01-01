import { defineConfig, devices } from "@playwright/test";

// Real inventory UI with synthetic HTTP responses; no operational database or login.
export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: ["inventory-invoice-separation.spec.ts", "inventory-batch-label.spec.ts"],
  workers: 1,
  fullyParallel: false,
  // Cold Vite startup includes the PDF renderer and the receiving workflow.
  timeout: 240000,
  expect: { timeout: 20000 },
  reporter: "list",
  use: { ...devices["Desktop Chrome"], headless: true, trace: "retain-on-failure" },
});
