import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Embedded PostgreSQL only: no environment credentials or remote database.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: {
    environment: "node", env: { TZ: "UTC" },
    include: ["tests/integration/equipment-create-db.test.ts", "tests/integration/service-order-compliance-close-db.test.ts", "tests/integration/equipment-time-measurements-db.test.ts"],
    testTimeout: 30000, hookTimeout: 60000,
  },
});
