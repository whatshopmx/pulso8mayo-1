import { describe, expect, it } from "vitest";
import { equipmentDateSchema, equipmentPriceSchema, equipmentPriceToCents, equipmentTypeSchema } from "@/lib/equipment/input";

describe("Equipment input contracts", () => {
  it.each([["1250.75", 125075], ["0", 0], ["0.29", 29], ["12.5", 1250], ["", null], ["21474836.47", 2147483647]])(
    "converts %s pesos to %s centavos", (text, cents) => expect(equipmentPriceToCents(text as string)).toBe(cents),
  );
  it.each(["-1", "NaN", "Infinity", "1,250.75", "1.001", "1e3", "21474836.48"])("rejects invalid price %s", (value) => {
    expect(() => equipmentPriceToCents(value)).toThrow();
  });
  it.each([-1, 1.5, Infinity, NaN, 2147483648])("rejects invalid API centavos %s", (value) => {
    expect(equipmentPriceSchema.safeParse(value).success).toBe(false);
  });
  it("validates real calendar dates and enumerated equipment types", () => {
    for (const value of ["2026-02-30", "2026-13-01", "invalid", "2026-02-30T00:00:00Z"]) {
      expect(equipmentDateSchema.safeParse(value).success).toBe(false);
    }
    expect(equipmentDateSchema.safeParse("2024-02-29").success).toBe(true);
    expect(equipmentDateSchema.safeParse("2026-12-01T06:00:00Z").success).toBe(true);
    expect(equipmentTypeSchema.safeParse("REFRIGERATOR").success).toBe(true);
    expect(equipmentTypeSchema.safeParse("KITCHEN").success).toBe(false);
  });
});
