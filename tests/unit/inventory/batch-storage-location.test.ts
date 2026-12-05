import { describe, it, expect } from "vitest";
import { inventoryBatches } from "@/lib/db/schema";

describe("INV-REM-14: vinculación de storageLocations a inventoryBatches", () => {
  it("declara storageLocationId nullable en inventoryBatches", () => {
    expect(inventoryBatches.storageLocationId).toBeDefined();
    expect(inventoryBatches.storageLocationId.notNull).toBe(false);
  });
});
