import { describe, expect, it } from "vitest";
import { pickEffectiveRule, ruleBlockers } from "@/lib/services/accounting/mapping-service";

describe("accounting rule deterministic resolution", () => {
  it("picks the active replacement rule when a legacy code was retired on the same effectiveFrom", () => {
    const candidates = [
      { id: "r-old-v2", code: "DEMO_DAILY_SALES_CUT", effectiveFrom: "2026-01-02", version: 2, active: false },
      { id: "r-new-v2", code: "DEMO_SALE_RECOGNIZED_V2", effectiveFrom: "2026-01-02", version: 2, active: true },
    ];
    const picked = pickEffectiveRule(candidates);
    expect(picked?.code).toBe("DEMO_SALE_RECOGNIZED_V2");
    expect(picked?.active).toBe(true);
  });

  it("preserves explicit suspension when a newer retired version has no active peer on that date", () => {
    const candidates = [
      { id: "r-v2", code: "EXPENSE_RECOGNIZED", effectiveFrom: "2026-06-01", version: 2, active: false },
      { id: "r-v1", code: "EXPENSE_RECOGNIZED", effectiveFrom: "2026-01-01", version: 1, active: true },
    ];
    const picked = pickEffectiveRule(candidates);
    expect(picked?.id).toBe("r-v2");
    expect(picked?.active).toBe(false);
    const blockers = ruleBlockers(picked, [], "2026-06-15", "EXPENSE_RECOGNIZED");
    expect(blockers.some((b) => b.code === "RULE_RETIRED")).toBe(true);
  });

  it("returns null when no candidates exist", () => {
    expect(pickEffectiveRule([])).toBeNull();
  });
});
