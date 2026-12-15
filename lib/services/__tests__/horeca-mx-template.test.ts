import { describe, expect, it } from "vitest";
import {
  CASH_FLOW_ROLES,
  SAT_GROUP_CODE_REGEX,
} from "@/lib/services/accounting/account-service";
import {
  getAccountingTemplate,
  HORECA_MX_NIF_TEMPLATE,
  HORECA_MX_NIF_TEMPLATE_ID,
} from "@/lib/services/accounting/templates/horeca-mx-nif";

const EXPECTED_17_EVENTS = [
  "EXPENSE_RECOGNIZED",
  "EXPENSE_PAYMENT",
  "SALE_RECOGNIZED",
  "SALE_REFUNDED",
  "SETTLEMENT_RECOGNIZED",
  "PURCHASE_RECEIVED",
  "PURCHASE_INVOICED",
  "PURCHASE_CREDITED",
  "INVOICE_PAID",
  "SERVICE_ORDER_RECOGNIZED",
  "SERVICE_ORDER_PAID",
  "PAYROLL_RECOGNIZED",
  "PAYROLL_PAID",
  "PAYROLL_EMPLOYER_PROVISION",
  "EMPLOYER_TAX_PAID",
  "PETTY_CASH_EXPENSE",
  "PETTY_CASH_REPLENISHED",
  "INVENTORY_USED",
  "INVENTORY_WASTED",
];

describe("HORECA Mexico NIF + SAT accounting template", () => {
  it("exposes between 65 and 80 postable accounts with unique valid codes and SAT Anexo 24 codes", () => {
    expect(getAccountingTemplate(HORECA_MX_NIF_TEMPLATE_ID)).toBe(HORECA_MX_NIF_TEMPLATE);
    expect(getAccountingTemplate("unknown")).toBeNull();

    const postable = HORECA_MX_NIF_TEMPLATE.accounts.filter(a => a.postable);
    expect(postable.length).toBeGreaterThanOrEqual(65);
    expect(postable.length).toBeLessThanOrEqual(80);

    const codeSet = new Set<string>();
    const byCode = new Map(HORECA_MX_NIF_TEMPLATE.accounts.map(a => [a.code, a]));

    for (const acc of HORECA_MX_NIF_TEMPLATE.accounts) {
      expect(codeSet.has(acc.code)).toBe(false);
      codeSet.add(acc.code);
      expect(acc.code).toMatch(/^[A-Z0-9][A-Z0-9._-]{0,31}$/);
      expect(acc.satGroupCode).toMatch(SAT_GROUP_CODE_REGEX);
      expect(CASH_FLOW_ROLES).toContain(acc.cashFlowRole);
      if (acc.parentCode !== null) {
        const parent = byCode.get(acc.parentCode);
        expect(parent).toBeDefined();
        expect(parent!.postable).toBe(false);
        expect(parent!.code).not.toBe(acc.code);
      }
    }
  });

  it("maps all 17 operational accounting rules to existing postable accounts with valid role patterns", () => {
    const postableCodes = new Set(
      HORECA_MX_NIF_TEMPLATE.accounts.filter(a => a.postable).map(a => a.code),
    );
    const ruleEvents = HORECA_MX_NIF_TEMPLATE.rules.map(r => r.eventType);
    expect(ruleEvents.length).toBe(19);
    expect(new Set(ruleEvents)).toEqual(new Set(EXPECTED_17_EVENTS));

    for (const rule of HORECA_MX_NIF_TEMPLATE.rules) {
      expect(rule.code).toMatch(/^[A-Z][A-Z0-9_]{2,31}$/);
      expect(rule.eventType).toMatch(/^[A-Z][A-Z0-9_]{2,39}$/);
      expect(rule.entries.length).toBeGreaterThan(0);

      const seenRoles = new Set<string>();
      for (const entry of rule.entries) {
        expect(entry.role).toMatch(/^[A-Z][A-Z0-9_]{2,39}$/);
        expect(seenRoles.has(entry.role)).toBe(false);
        seenRoles.add(entry.role);
        expect(postableCodes.has(entry.accountCode)).toBe(true);
      }
    }
  });
});
