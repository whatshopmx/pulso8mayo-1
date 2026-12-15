import { describe, expect, it } from "vitest";
import {
  normalizeCfdiUuid,
  normalizeJournalCfdis,
} from "@/lib/services/accounting/journal-cfdi-service";

describe("accounting journal CFDI normalization & deduplication", () => {
  it("normalizes valid UUIDs to lowercase and rejects invalid values", () => {
    expect(normalizeCfdiUuid("  A1B2C3D4-E5F6-4789-ABCD-0123456789EF ")).toBe(
      "a1b2c3d4-e5f6-4789-abcd-0123456789ef",
    );
    expect(normalizeCfdiUuid("not-a-uuid")).toBeNull();
    expect(normalizeCfdiUuid("")).toBeNull();
    expect(normalizeCfdiUuid(null)).toBeNull();
  });

  it("deduplicates N:M CFDIs by UUID and uppercases RFC and currency", () => {
    const items = normalizeJournalCfdis([
      {
        cfdiUuid: "B1B2C3D4-E5F6-4789-ABCD-0123456789EF",
        rfcEmisor: "aaa010101aaa",
        rfcReceptor: "bbb010101bbb",
        totalCents: 116_000,
        currency: "mxn",
        sourceTable: "invoices",
        sourceRecordId: "inv-1",
      },
      {
        cfdiUuid: "b1b2c3d4-e5f6-4789-abcd-0123456789ef", // duplicate
        rfcEmisor: "aaa010101aaa",
        rfcReceptor: "bbb010101bbb",
        totalCents: 116_000,
        currency: "MXN",
        sourceTable: "invoices",
        sourceRecordId: "inv-1",
      },
      {
        cfdiUuid: "A1B2C3D4-E5F6-4789-ABCD-0123456789EF",
        rfcEmisor: "ccc010101ccc",
        rfcReceptor: "bbb010101bbb",
        totalCents: 50_000,
        sourceTable: "invoices",
        sourceRecordId: "inv-2",
      },
      {
        cfdiUuid: "invalid-uuid",
        totalCents: 1000,
        sourceTable: "invoices",
        sourceRecordId: "inv-3",
      },
    ]);

    expect(items).toHaveLength(2);
    expect(items[0].cfdiUuid).toBe("a1b2c3d4-e5f6-4789-abcd-0123456789ef");
    expect(items[0].rfcEmisor).toBe("CCC010101CCC");
    expect(items[1].cfdiUuid).toBe("b1b2c3d4-e5f6-4789-abcd-0123456789ef");
    expect(items[1].currency).toBe("MXN");
  });
});
