import { describe, expect, it } from "vitest";
import {
  accountCreateSchema,
  accountPatchSchema,
  SAT_GROUP_CODE_REGEX,
} from "@/lib/services/accounting/account-service";

describe("accounting account SAT & cashFlowRole metadata validation", () => {
  it("accepts valid SAT Anexo 24 group codes and cashFlowRole on create", () => {
    const parsed = accountCreateSchema.parse({
      code: "102.01",
      name: "Bancos nacionales",
      kind: "ASSET",
      normalBalance: "DEBIT",
      validFrom: "2026-01-01",
      satGroupCode: "102.01",
      cashFlowRole: "CASH",
    });
    expect(parsed.satGroupCode).toBe("102.01");
    expect(parsed.cashFlowRole).toBe("CASH");
  });

  it("allows 3-digit parent SAT codes and normalizes empty strings to null", () => {
    expect(SAT_GROUP_CODE_REGEX.test("102")).toBe(true);
    expect(SAT_GROUP_CODE_REGEX.test("601.01")).toBe(true);

    const parsed = accountPatchSchema.parse({
      satGroupCode: "   ",
      cashFlowRole: "",
    });
    expect(parsed.satGroupCode).toBeNull();
    expect(parsed.cashFlowRole).toBeNull();
  });

  it("rejects malformed SAT group codes and invalid cashFlowRole values", () => {
    expect(() =>
      accountCreateSchema.parse({
        code: "102.01",
        name: "Bancos",
        kind: "ASSET",
        normalBalance: "DEBIT",
        validFrom: "2026-01-01",
        satGroupCode: "102.1",
      }),
    ).toThrow();

    expect(() =>
      accountCreateSchema.parse({
        code: "102.01",
        name: "Bancos",
        kind: "ASSET",
        normalBalance: "DEBIT",
        validFrom: "2026-01-01",
        satGroupCode: "ABC.01",
      }),
    ).toThrow();

    expect(() =>
      accountPatchSchema.parse({
        cashFlowRole: "OTHER",
      }),
    ).toThrow();
  });

  it("remains backwards-compatible when satGroupCode and cashFlowRole are omitted", () => {
    const parsed = accountCreateSchema.parse({
      code: "501.01",
      name: "Costo de ventas",
      kind: "EXPENSE",
      normalBalance: "DEBIT",
      validFrom: "2026-01-01",
    });
    expect(parsed.satGroupCode).toBeUndefined();
    expect(parsed.cashFlowRole).toBeUndefined();
  });
});
