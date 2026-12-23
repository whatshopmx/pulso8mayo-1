import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "equipment-edit.spec.ts",
  workers: 1,
  timeout: 60_000,
  use: { browserName: "chromium", locale: "es-MX", timezoneId: "America/Mexico_City" },
});
