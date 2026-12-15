import { assertCents, sumCents, type JournalSideLine } from "./amounts";

export type PayrollPlanInput =
  | {
      kind: "RECOGNITION";
      baseSalaryCents: number;
      holidayPayCents: number;
      overtimePayCents: number;
      aguinaldoCents: number;
      propinasCents: number;
      totalPercepcionesCents: number;
      totalDeduccionesCents: number;
      isrWithheldCents?: number;
      imssEmployeeCents?: number;
      infonavitEmployeeCents?: number;
      otherDeductionsCents?: number;
    }
  | { kind: "PAYMENT"; amountCents: number; netCents: number; paidCents: number };

export type PayrollRole =
  | "PAYROLL_EXPENSE"
  | "TIPS_PAYABLE"
  | "PAYROLL_PAYABLE"
  | "PAYROLL_DEDUCTIONS"
  | "PAYROLL_ISR_WITHHELD"
  | "PAYROLL_IMSS_EMPLOYEE"
  | "PAYROLL_INFONAVIT_EMPLOYEE"
  | "PAYROLL_OTHER_DEDUCTIONS"
  | "PAYMENT_SOURCE";

export const GRANULAR_DEDUCTION_ROLES: ReadonlySet<PayrollRole> = new Set([
  "PAYROLL_ISR_WITHHELD",
  "PAYROLL_IMSS_EMPLOYEE",
  "PAYROLL_INFONAVIT_EMPLOYEE",
  "PAYROLL_OTHER_DEDUCTIONS",
]);

/** Never infer zero deductions from an absent amount. */
export function payrollNetCents(receipt: { totalPercepcionesCents: number; totalDeduccionesCents: number }): number {
  const gross = assertCents(receipt.totalPercepcionesCents), deductions = assertCents(receipt.totalDeduccionesCents);
  if (deductions > gross) throw new RangeError("Las deducciones exceden las percepciones documentadas.");
  return gross - deductions;
}

/** Amounts only: adapters must verify confirmation, source ownership and frozen obligations.
 * Employer charges estimated by labor-cost-service are not documented payroll amounts.
 */
export function payrollPlan(input: PayrollPlanInput): (JournalSideLine & { role: PayrollRole })[] {
  const lines: (JournalSideLine & { role: PayrollRole })[] = [];
  const add = (role: PayrollRole, amount: number, debit: boolean) => {
    if (amount) lines.push({ role, debitCents: debit ? amount : 0, creditCents: debit ? 0 : amount });
  };
  if (input.kind === "PAYMENT") {
    const amount = assertCents(input.amountCents), net = assertCents(input.netCents);
    const paid = assertCents(input.paidCents);
    if (!amount) throw new RangeError("El pago debe ser positivo.");
    if (paid > net || amount > net - paid) throw new RangeError("El pago excede el saldo de nómina reconocido.");
    add("PAYROLL_PAYABLE", amount, true);
    add("PAYMENT_SOURCE", amount, false);
    return lines;
  }
  const salary = sumCents([input.baseSalaryCents, input.holidayPayCents, input.overtimePayCents, input.aguinaldoCents]);
  const tips = assertCents(input.propinasCents), gross = assertCents(input.totalPercepcionesCents);
  const net = payrollNetCents(input), deductions = input.totalDeduccionesCents;
  if (!gross || sumCents([salary, tips]) !== gross) {
    throw new RangeError("Las percepciones documentadas no coinciden con sus componentes.");
  }
  add("PAYROLL_EXPENSE", salary, true);
  // Sales already credited this liability. Paying assigned tips must not create labor expense.
  add("TIPS_PAYABLE", tips, true);
  add("PAYROLL_PAYABLE", net, false);

  const hasGranularBreakdown =
    input.isrWithheldCents !== undefined ||
    input.imssEmployeeCents !== undefined ||
    input.infonavitEmployeeCents !== undefined ||
    input.otherDeductionsCents !== undefined;

  if (hasGranularBreakdown) {
    const isr = assertCents(input.isrWithheldCents ?? 0);
    const imss = assertCents(input.imssEmployeeCents ?? 0);
    const infonavit = assertCents(input.infonavitEmployeeCents ?? 0);
    const other = assertCents(input.otherDeductionsCents ?? 0);
    if (sumCents([isr, imss, infonavit, other]) !== deductions) {
      throw new RangeError("El desglose de deducciones (ISR + IMSS + INFONAVIT + otras) no coincide con el total de deducciones.");
    }
    add("PAYROLL_ISR_WITHHELD", isr, false);
    add("PAYROLL_IMSS_EMPLOYEE", imss, false);
    add("PAYROLL_INFONAVIT_EMPLOYEE", infonavit, false);
    add("PAYROLL_OTHER_DEDUCTIONS", other, false);
  } else {
    add("PAYROLL_DEDUCTIONS", deductions, false);
  }
  return lines;
}
