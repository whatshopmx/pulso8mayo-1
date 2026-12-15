import { describe, expect, it } from "vitest";
import { exportQuerySchema } from "@/lib/services/accounting/export-service";

describe("accounting export query schema (Phase 1 Mexican formats)", () => {
  it("accepts all 6 supported export formats and defaults tipoEnvio to N", () => {
    const formats = [
      "csv",
      "pdf",
      "contpaqi_txt",
      "coi_csv",
      "sat_catalogo_xml",
      "sat_balanza_xml",
    ] as const;

    for (const format of formats) {
      const parsed = exportQuerySchema.parse({ year: 2026, month: 4, format });
      expect(parsed.format).toBe(format);
      expect(parsed.tipoEnvio).toBe("N");
    }
  });

  it("accepts Complementaria (C) with fechaModBal and rejects unknown formats", () => {
    const comp = exportQuerySchema.parse({
      year: 2026,
      month: 4,
      format: "sat_balanza_xml",
      tipoEnvio: "C",
      fechaModBal: "2026-05-02",
    });
    expect(comp.tipoEnvio).toBe("C");
    expect(comp.fechaModBal).toBe("2026-05-02");

    expect(() =>
      exportQuerySchema.parse({ year: 2026, month: 4, format: "xlsx" }),
    ).toThrow();
  });
});
