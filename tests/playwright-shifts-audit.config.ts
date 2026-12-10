import { defineConfig, devices } from "@playwright/test";

/** Real scheduling components with HTTP boundaries; no Next, auth or database. */
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["shifts-audit.spec.ts", "shifts-template.spec.ts", "shifts-bulk.spec.ts", "shifts-export.spec.ts"],
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 10_000 },
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    timezoneId: "America/Mexico_City",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
});
