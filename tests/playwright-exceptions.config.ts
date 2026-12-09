import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e", testMatch: "exceptions-usability.spec.ts",
  outputDir: "../.tmp/exceptions-playwright", workers: 1, timeout: 60_000,
  expect: { timeout: 10_000 }, reporter: "list",
  use: { ...devices["Desktop Chrome"], headless: true, storageState: { cookies: [], origins: [] } },
});
