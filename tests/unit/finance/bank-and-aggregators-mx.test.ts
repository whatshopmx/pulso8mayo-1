import { describe, it, expect } from "vitest";
import { parseBankStatementCsv } from "@/lib/services/bank-statement-service";
import {
  computeSettlementVarianceCents,
  computeAggregatorArt113AWithholdings,
  settlementStatusForVariance,
} from "@/lib/services/aggregator-settlement-rules";

describe("MX Bank Cargo/Abono CSV & Aggregators Art. 113-A (Task 27)", () => {
  it("parses BBVA/Banorte CSV with preamble header lines and separate Cargo/Abono columns", () => {
    const bbvaCsv = [
      "BBVA Mexico S.A.",
      "Cuenta: 0123456789",
      "Periodo: 01/12/2026 - 31/12/2026",
      "Fecha,Descripcion,Cargo,Abono,Referencia",
      "08/12/2026,PAGO PROVEEDOR CARNES,12500.50,,SPEI001",
      "08/12/2026,DEPOSITO VENTAS CLIP,,45000.00,CLIP992",
    ].join("\n");

    const parsed = parseBankStatementCsv(bbvaCsv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toEqual({
      valueDate: "2026-12-08",
      description: "PAGO PROVEEDOR CARNES",
      amountCents: -1250050,
      reference: "SPEI001",
    });
    expect(parsed.rows[1]).toEqual({
      valueDate: "2026-12-08",
      description: "DEPOSITO VENTAS CLIP",
      amountCents: 4500000,
      reference: "CLIP992",
    });
  });

  it("reconciles aggregator settlements with co-funded promos, chargebacks, and Art. 113-A / 18-J withholdings", () => {
    const variance = computeSettlementVarianceCents({
      posSalesCents: 100_000, // $1,000.00
      commissionCents: 25_000, // $250.00
      coFundedPromosCents: 5_000, // $50.00
      chargebacksCents: 2_000, // $20.00
      withheldIsrCents: 1_000, // $10.00
      withheldIvaCents: 8_000, // $80.00
      netDepositedCents: 59_000, // $590.00
    });
    expect(variance).toBe(0);
    expect(settlementStatusForVariance(variance)).toBe("RECONCILED");
  });

  it("computes Art. 113-A / 18-J withholdings for Persona Física vs Persona Moral", () => {
    expect(
      computeAggregatorArt113AWithholdings({
        subtotalSalesCents: 100_000,
        entityType: "PERSONA_MORAL",
        hasRfcOnFile: true,
      })
    ).toEqual({ withheldIsrCents: 0, withheldIvaCents: 0, totalWithheldCents: 0 });

    expect(
      computeAggregatorArt113AWithholdings({
        subtotalSalesCents: 100_000,
        entityType: "PERSONA_FISICA",
        hasRfcOnFile: true,
      })
    ).toEqual({ withheldIsrCents: 1_000, withheldIvaCents: 8_000, totalWithheldCents: 9_000 });
  });
});
