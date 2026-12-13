import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "date-input.spec.ts",
  workers: 1,
  timeout: 60_000,
  use: { browserName: "chromium", locale: "en-US", timezoneId: "America/Mexico_City" },
});
