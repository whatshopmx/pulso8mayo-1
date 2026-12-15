import { assertCents } from "./amounts";

export interface ProratedTaxInput {
  totalPayableCents: number;
  totalTaxCents: number;
  previouslyPaidCents: number;
  previouslyReclassifiedTaxCents: number;
  paymentAmountCents: number;
}

/**
 * Cumulative BigInt prorating for cash-basis VAT reclassification on partial payments.
 * Mirrors `proratedMovementValue` in inventory-contract.ts so the final partial payment
 * conserves every single cent of `totalTaxCents` without drift.
 */
export function proratedTaxReclassificationCents(input: ProratedTaxInput): number {
  const totalPayable = assertCents(input.totalPayableCents);
  const totalTax = assertCents(input.totalTaxCents);
  const prevPaid = assertCents(input.previouslyPaidCents);
  const prevTax = assertCents(input.previouslyReclassifiedTaxCents);
  const payment = assertCents(input.paymentAmountCents);

  if (totalPayable <= 0) {
    throw new RangeError("El total por pagar debe ser positivo para prorratear el IVA.");
  }
  if (payment <= 0) {
    throw new RangeError("El importe del pago debe ser positivo.");
  }
  if (prevPaid + payment > totalPayable) {
    throw new RangeError("El pago acumulado excede el total de la obligación.");
  }
  if (prevTax > totalTax) {
    throw new RangeError("El IVA ya reclasificado excede el IVA documentado.");
  }
  if (totalTax === 0 || prevTax === totalTax) return 0;

  const paidAfter = prevPaid + payment;
  const targetCumulative =
    paidAfter === totalPayable
      ? BigInt(totalTax)
      : (BigInt(totalTax) * BigInt(paidAfter) * BigInt(2) + BigInt(totalPayable)) /
        (BigInt(totalPayable) * BigInt(2));

  const delta = targetCumulative - BigInt(prevTax);
  if (delta <= BigInt(0)) return 0;
  const remaining = BigInt(totalTax - prevTax);
  return Number(delta > remaining ? remaining : delta);
}

/**
 * Effective bridge ratio VAT reclassification for TPV / delivery gateway settlements.
 * Uses `pendingSalesTaxBalance / totalReceivableOutstanding` so non-VAT components
 * (tips, 0% and exempt sales) are never over-taxed, and settling the final receivable
 * drains `SALES_TAX_PENDING` to exact 0.
 */
export function settlementPendingVatCents(input: {
  grossSettledCents: number;
  totalReceivableOutstandingCents: number;
  pendingSalesTaxBalanceCents: number;
}): number {
  const gross = assertCents(input.grossSettledCents);
  const outstanding = Math.max(0, Math.trunc(input.totalReceivableOutstandingCents));
  const pendingTax = Math.max(0, Math.trunc(input.pendingSalesTaxBalanceCents));

  if (gross <= 0 || outstanding <= 0 || pendingTax <= 0) return 0;
  if (gross >= outstanding) return pendingTax;

  const computed =
    (BigInt(pendingTax) * BigInt(gross) * BigInt(2) + BigInt(outstanding)) /
    (BigInt(outstanding) * BigInt(2));
  if (computed <= BigInt(0)) return 0;
  return Number(computed > BigInt(pendingTax) ? BigInt(pendingTax) : computed);
}

/**
 * Resolves a preferred Mexican fiscal role with automatic fallback to a legacy role
 * so existing rules keep working seamlessly until superseded by `effectiveFrom`.
 */
export function resolveTaxRoleEntry<T extends { role: string }>(
  entries: readonly T[],
  preferredRole: string,
  legacyRole: string,
): { entry: T | null; role: string | null } {
  const preferred = entries.find(e => e.role === preferredRole);
  if (preferred) return { entry: preferred, role: preferredRole };
  const legacy = entries.find(e => e.role === legacyRole);
  if (legacy) return { entry: legacy, role: legacyRole };
  return { entry: null, role: null };
}
