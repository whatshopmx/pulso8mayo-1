import { describe, expect, it } from "vitest";
import { buildAnnualClosingLines } from "@/lib/services/accounting/close-service";

describe("annual closing journal builder (NIF — zeroing INCOME & EXPENSE to EQUITY)", () => {
  it("zeroes all INCOME and EXPENSE accounts and credits net profit to retained earnings", () => {
    const { lines, netIncomeCents } = buildAnnualClosingLines(
      [
        { accountId: "inc-food", code: "401.01", name: "Ventas alimentos", kind: "INCOME", debitCents: 10_000, creditCents: 1_010_000 },
        { accountId: "exp-cogs", code: "501.01", name: "Costo de ventas", kind: "EXPENSE", debitCents: 350_000, creditCents: 0 },
        { accountId: "exp-rent", code: "602.01", name: "Renta", kind: "EXPENSE", debitCents: 250_000, creditCents: 0 },
      ],
      "eq-retained",
      2026,
    );

    expect(netIncomeCents).toBe(400_000); // 1,000,000 - 600,000
    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(1_000_000);
    expect(credits).toBe(1_000_000);

    // Every P&L account + its closing line nets to 0
    const incLine = lines.find(l => l.accountId === "inc-food")!;
    expect(incLine.debitCents).toBe(1_000_000);
    const eqLine = lines.find(l => l.accountId === "eq-retained")!;
    expect(eqLine.creditCents).toBe(400_000);
  });

  it("debits retained earnings when the fiscal year ends in a net loss", () => {
    const { lines, netIncomeCents } = buildAnnualClosingLines(
      [
        { accountId: "inc-food", code: "401.01", name: "Ventas", kind: "INCOME", debitCents: 0, creditCents: 200_000 },
        { accountId: "exp-rent", code: "602.01", name: "Renta", kind: "EXPENSE", debitCents: 350_000, creditCents: 0 },
      ],
      "eq-retained",
      2026,
    );

    expect(netIncomeCents).toBe(-150_000);
    const debits = lines.reduce((s, l) => s + l.debitCents, 0);
    const credits = lines.reduce((s, l) => s + l.creditCents, 0);
    expect(debits).toBe(350_000);
    expect(credits).toBe(350_000);
    expect(lines.find(l => l.accountId === "eq-retained")?.debitCents).toBe(150_000);
  });
});
