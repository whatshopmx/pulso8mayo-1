import { describe, expect, it } from "vitest";
import {
  applyTemplateSchema,
  planTemplateApplication,
} from "@/lib/services/accounting/template-service";
import { HORECA_MX_NIF_TEMPLATE } from "@/lib/services/accounting/templates/horeca-mx-nif";

describe("accounting template application planner (dryRun, merge & idempotency)", () => {
  it("plans all accounts and all 17 rules on an empty company catalog", () => {
    const input = applyTemplateSchema.parse({
      dryRun: true,
      mode: "EMPTY_ONLY",
      effectiveFrom: "2026-01-01",
    });
    const plan = planTemplateApplication(
      HORECA_MX_NIF_TEMPLATE,
      new Set(),
      new Set(),
      new Set(),
      input,
    );

    expect(plan.summary.accountsToCreate).toBe(HORECA_MX_NIF_TEMPLATE.accounts.length);
    expect(plan.summary.accountsSkippedExisting).toBe(0);
    expect(plan.summary.rulesToCreate).toBe(HORECA_MX_NIF_TEMPLATE.rules.length);
    expect(plan.summary.rulesSkippedExisting).toBe(0);
  });

  it("never overwrites existing account codes or existing rule eventTypes in MERGE mode", () => {
    const input = applyTemplateSchema.parse({
      dryRun: false,
      mode: "MERGE",
      effectiveFrom: "2026-01-01",
    });
    const existingAccounts = new Set(["101.01", "102.01", "201.01"]);
    const existingRuleEvents = new Set(["EXPENSE_RECOGNIZED", "SALE_RECOGNIZED"]);

    const plan = planTemplateApplication(
      HORECA_MX_NIF_TEMPLATE,
      existingAccounts,
      existingRuleEvents,
      new Set(),
      input,
    );

    expect(plan.summary.accountsSkippedExisting).toBe(3);
    expect(plan.summary.accountsToCreate).toBe(HORECA_MX_NIF_TEMPLATE.accounts.length - 3);
    expect(plan.summary.rulesSkippedExisting).toBe(2);
    expect(plan.summary.rulesToCreate).toBe(HORECA_MX_NIF_TEMPLATE.rules.length - 2);

    // Re-running after applying everything must be 100% idempotent (0 new accounts, 0 new rules)
    const allCodes = new Set(HORECA_MX_NIF_TEMPLATE.accounts.map(a => a.code));
    const allEvents = new Set(HORECA_MX_NIF_TEMPLATE.rules.map(r => r.eventType));
    const rerun = planTemplateApplication(HORECA_MX_NIF_TEMPLATE, allCodes, allEvents, new Set(), input);
    expect(rerun.summary.accountsToCreate).toBe(0);
    expect(rerun.summary.rulesToCreate).toBe(0);
  });

  it("applies user name/SAT overrides and skips rules whose required accounts were excluded", () => {
    const input = applyTemplateSchema.parse({
      dryRun: true,
      mode: "MERGE",
      effectiveFrom: "2026-02-01",
      excludedAccountCodes: ["501.01"],
      accountOverrides: [
        { code: "102.01", name: "BBVA Operativa Matriz", satGroupCode: "102.01", cashFlowRole: "CASH" },
      ],
    });
    const plan = planTemplateApplication(
      HORECA_MX_NIF_TEMPLATE,
      new Set(),
      new Set(),
      new Set(),
      input,
    );

    const bank = plan.accounts.find(a => a.code === "102.01");
    expect(bank?.name).toBe("BBVA Operativa Matriz");

    const cogsRule = plan.rules.find(r => r.eventType === "INVENTORY_USED");
    expect(cogsRule?.status).toBe("SKIP_MISSING_ACCOUNTS");
    expect(cogsRule?.reason).toContain("501.01");
  });
});
