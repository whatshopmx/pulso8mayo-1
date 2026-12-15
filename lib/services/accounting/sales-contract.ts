import { z } from "zod";

const cents = z.number().int().min(0).max(2_147_483_647);
const day = z.iso.date().refine(value => value >= "0001-01-01", "Fecha inválida.");

export const salesAmountFields = [
  "totalCents",
  "cashCents",
  "cardCents",
  "platformCents",
  "otherCents",
  "revenueCents",
  "revenueZeroRateCents",
  "revenueExemptCents",
  "discountCents",
  "taxCents",
  "iepsCents",
  "tipsCents",
] as const;

const amounts = {
  totalCents: cents.min(1),
  cashCents: cents,
  cardCents: cents,
  platformCents: cents,
  otherCents: cents,
  revenueCents: cents,
  revenueZeroRateCents: cents.default(0),
  revenueExemptCents: cents.default(0),
  discountCents: cents,
  taxCents: cents,
  iepsCents: cents.default(0),
  tipsCents: cents,
};

const evidence = {
  documentId: z.uuid(),
  documentReference: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(5).max(500),
};

export type SalesAmounts = {
  totalCents: number;
  cashCents: number;
  cardCents: number;
  platformCents: number;
  otherCents: number;
  revenueCents: number;
  revenueZeroRateCents?: number;
  revenueExemptCents?: number;
  discountCents: number;
  taxCents: number;
  iepsCents?: number;
  tipsCents: number;
};

function balanced(value: SalesAmounts) {
  const zeroRate = value.revenueZeroRateCents ?? 0;
  const exempt = value.revenueExemptCents ?? 0;
  const ieps = value.iepsCents ?? 0;
  const grossRevenue = value.revenueCents + zeroRate + exempt;
  return (
    grossRevenue >= value.discountCents &&
    value.totalCents === value.cashCents + value.cardCents + value.platformCents + value.otherCents &&
    value.totalCents === grossRevenue - value.discountCents + value.taxCents + ieps + value.tipsCents
  );
}

export const saleDeclarationSchema = z
  .object({
    ...amounts,
    ...evidence,
    cutId: z.uuid(),
    totalIncludesTaxAndTips: z.literal(true),
    version: z.number().int().min(1).max(2_147_483_647).default(1),
    originalId: z.uuid().nullable().optional(),
  })
  .strict()
  .refine(balanced, "El bruto, medios de cobro, impuesto, IEPS, propinas y descuento no cuadran.")
  .refine(
    value => (value.version === 1) === !value.originalId,
    "La versión corregida debe referir a su venta anterior.",
  );

export const refundDeclarationSchema = z
  .object({ ...amounts, ...evidence, originalId: z.uuid(), accountingDate: day })
  .strict()
  .refine(balanced, "El desglose de la devolución no cuadra.");

export type SaleDeclaration = z.input<typeof saleDeclarationSchema>;
export type RefundDeclaration = z.input<typeof refundDeclarationSchema>;

/**
 * Splits transferred VAT (`taxCents`) proportionally between cash collected immediately
 * (`SALES_TAX_COLLECTED`) and non-cash receivables (`SALES_TAX_PENDING`).
 * Guarantees `collectedCents + pendingCents === taxCents` to the exact cent.
 */
export function splitSalesTaxByCollection(value: Pick<SalesAmounts, "totalCents" | "cashCents" | "cardCents" | "platformCents" | "otherCents" | "taxCents">): {
  collectedCents: number;
  pendingCents: number;
} {
  if (value.taxCents <= 0) return { collectedCents: 0, pendingCents: 0 };
  const nonCash = value.cardCents + value.platformCents + value.otherCents;
  if (nonCash <= 0) return { collectedCents: value.taxCents, pendingCents: 0 };
  if (value.cashCents <= 0) return { collectedCents: 0, pendingCents: value.taxCents };

  const collected = Number(
    (BigInt(value.taxCents) * BigInt(value.cashCents) * BigInt(2) + BigInt(value.totalCents)) /
      (BigInt(value.totalCents) * BigInt(2)),
  );
  const clamped = Math.max(0, Math.min(value.taxCents, collected));
  return { collectedCents: clamped, pendingCents: value.taxCents - clamped };
}

export interface SalesComponentOptions {
  /** Split VAT into SALES_TAX_COLLECTED (cash) and SALES_TAX_PENDING (card/platform/other). */
  splitSalesTax?: boolean;
  /** Separate 0% and exempt revenue into dedicated roles when configured. */
  splitRevenueRates?: boolean;
}

/** Gross includes tax/IEPS/tips after discount. Never subtract the discount twice. */
export function salesComponents(value: SalesAmounts, options: SalesComponentOptions = {}) {
  const zeroRate = value.revenueZeroRateCents ?? 0;
  const exempt = value.revenueExemptCents ?? 0;
  const ieps = value.iepsCents ?? 0;

  // Apply discount sequentially (16% -> 0% -> exempt) preserving exact net revenue total.
  const disc16 = Math.min(value.discountCents, value.revenueCents);
  const remAfter16 = value.discountCents - disc16;
  const disc0 = Math.min(remAfter16, zeroRate);
  const discExempt = remAfter16 - disc0;

  const net16 = value.revenueCents - disc16;
  const net0 = zeroRate - disc0;
  const netExempt = exempt - discExempt;

  const revenueLines = options.splitRevenueRates
    ? [
        { role: "SALES_REVENUE", amount: net16, debit: false },
        { role: "SALES_REVENUE_ZERO", amount: net0, debit: false },
        { role: "SALES_REVENUE_EXEMPT", amount: netExempt, debit: false },
      ]
    : [{ role: "SALES_REVENUE", amount: net16 + net0 + netExempt, debit: false }];

  const taxLines = options.splitSalesTax
    ? (() => {
        const { collectedCents, pendingCents } = splitSalesTaxByCollection(value);
        return [
          { role: "SALES_TAX_COLLECTED", amount: collectedCents, debit: false },
          { role: "SALES_TAX_PENDING", amount: pendingCents, debit: false },
        ];
      })()
    : [{ role: "SALES_TAX", amount: value.taxCents, debit: false }];

  return [
    { role: "CASH", amount: value.cashCents, debit: true },
    { role: "CARD_RECEIVABLE", amount: value.cardCents, debit: true },
    { role: "PLATFORM_RECEIVABLE", amount: value.platformCents, debit: true },
    { role: "OTHER_RECEIVABLE", amount: value.otherCents, debit: true },
    ...revenueLines,
    ...taxLines,
    { role: "IEPS_PAYABLE", amount: ieps, debit: false },
    { role: "TIPS_PAYABLE", amount: value.tipsCents, debit: false },
  ].filter(component => component.amount > 0);
}
