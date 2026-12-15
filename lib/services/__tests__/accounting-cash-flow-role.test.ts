import { describe, expect, it } from "vitest";
import {
  classifyJournalActivity,
  isCashAccountCandidate,
} from "@/lib/services/accounting/cash-flow-service";

describe("accounting cash-flow explicit cashFlowRole classification", () => {
  it("gives explicit cashFlowRole full precedence in isCashAccountCandidate", () => {
    // Non-standard code/name explicitly marked CASH -> treated as cash
    expect(isCashAccountCandidate("999.01", "Fondo especial sucursal", "ASSET", new Set(), "CASH", false)).toBe(true);
    // Standard 102 bank code explicitly marked OPERATING or NONE -> NOT treated as cash
    expect(isCashAccountCandidate("102.01", "Bancos", "ASSET", new Set(["BANK"]), "OPERATING", true)).toBe(false);
    expect(isCashAccountCandidate("101.01", "Caja", "ASSET", new Set(["CASH"]), "NONE", false)).toBe(false);
  });

  it("preserves legacy heuristic fallback when cashFlowRole is null/undefined", () => {
    expect(isCashAccountCandidate("102.01", "BBVA Operativa", "ASSET", new Set(), null, false)).toBe(true);
    expect(isCashAccountCandidate("120.01", "Clientes", "ASSET", new Set(), null, false)).toBe(false);
    expect(isCashAccountCandidate("120.01", "Cuenta Tesorería", "ASSET", new Set(), null, true)).toBe(true);
  });

  it("prioritizes explicit cashFlowRole on counterpart lines over legacy name/prefix heuristics", () => {
    // Account named "Equipo" (legacy INVESTING heuristic) explicitly classified OPERATING -> OPERATING
    expect(
      classifyJournalActivity(null, [
        { kind: "ASSET", code: "156.01", name: "Equipo desechable", absCents: 50_000, cashFlowRole: "OPERATING" },
      ]),
    ).toBe("OPERATING");

    // Account with generic code explicitly classified INVESTING -> INVESTING
    expect(
      classifyJournalActivity(null, [
        { kind: "ASSET", code: "199.01", name: "Remodelación local", absCents: 200_000, cashFlowRole: "INVESTING" },
      ]),
    ).toBe("INVESTING");

    // Account explicitly classified FINANCING -> FINANCING
    expect(
      classifyJournalActivity(null, [
        { kind: "LIABILITY", code: "205.01", name: "Acreedor socio", absCents: 500_000, cashFlowRole: "FINANCING" },
      ]),
    ).toBe("FINANCING");
  });

  it("falls back to legacy heuristics when counterpart cashFlowRole is null", () => {
    expect(
      classifyJournalActivity(null, [
        { kind: "ASSET", code: "156.01", name: "Equipo de cocina", absCents: 100_000, cashFlowRole: null },
      ]),
    ).toBe("INVESTING");

    expect(
      classifyJournalActivity(null, [
        { kind: "EQUITY", code: "301.01", name: "Capital social", absCents: 500_000, cashFlowRole: null },
      ]),
    ).toBe("FINANCING");

    expect(
      classifyJournalActivity(null, [
        { kind: "EXPENSE", code: "601.01", name: "Renta", absCents: 30_000, cashFlowRole: null },
      ]),
    ).toBe("OPERATING");
  });
});
