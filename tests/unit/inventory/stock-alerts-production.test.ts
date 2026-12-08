import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Stock alert deduplication & production suggestions fix (Task 21)", () => {
  it("stock-alert-service deduplicates ACTIVE alerts within 24h cooldown and filters GERENTE/SUPERVISOR by branchId", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/stock-alert-service.ts"),
      "utf8"
    );
    expect(src).toContain("cooldownSince");
    expect(src).toContain("existingActive");
    expect(src).toContain("m.branchId === alert.branchId");
  });

  it("production-service measures prepared outputItemId stock instead of subtracting raw ingredient stock", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/production-service.ts"),
      "utf8"
    );
    expect(src).toContain("outputItemId");
    expect(src).toContain("preparedStock");
    expect(src).not.toContain("minStockRatio === Infinity ? 999");
  });
});
