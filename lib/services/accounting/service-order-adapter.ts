import { and, eq, sql } from "drizzle-orm";
import { ApiError } from "@/lib/api/error";
import {
  accountingEvents,
  accountingJournals,
  accountingSourceLinks,
  financialPeriods,
  invoices,
  operatingExpenses,
  paymentRunItems,
  paymentRuns,
  serviceOrders,
} from "@/lib/db/schema";
import type { withCompanyContext } from "@/lib/db/tenant-context";
import { assertCents } from "./amounts";
import { finishAccountingEventIn, recordAccountingEventIn } from "./event-store";
import { isAccountingPostingEnabled } from "./expense-adapter";
import { attachJournalCfdisIn } from "./journal-cfdi-service";
import { insertJournalLines, postInTransaction } from "./journal-service";
import { resolveRuleIn, ruleBlockerMessage } from "./mapping-service";
import { proratedTaxReclassificationCents, resolveTaxRoleEntry } from "./tax-reclassification";
import { resolveLegalEntityForBankAccountIn, resolveLegalEntityForBranchIn } from "./legal-entity-service";

type Tx = Parameters<Parameters<typeof withCompanyContext>[1]>[0];
type EventRow = typeof accountingEvents.$inferSelect;

export const SERVICE_ORDER_SOURCES = {
  SERVICE_ORDER: "SERVICE_ORDER_RECOGNIZED",
  SERVICE_ORDER_PAYMENT: "SERVICE_ORDER_PAID",
} as const;

export interface ServiceOrderJournalLine {
  accountId: string;
  costCenterId: string | null;
  debitCents: number;
  creditCents: number;
  memo: string | null;
}

/**
 * Construye líneas de partida doble para el reconocimiento de una Orden de Servicio
 * cerrada y facturada: Cargo a Gasto (subtotal) + IVA por acreditar (tax) + IEPS (si aplica) /
 * Abono a Proveedores por pagar (total) + Retenciones ISR/IVA por pagar (si aplican).
 */
export function buildServiceOrderRecognitionLines(input: {
  subtotalCents: number;
  taxCents: number;
  iepsCents?: number;
  isrWithheldCents?: number;
  ivaWithheldCents?: number;
  totalCents: number;
  expenseAccountId: string;
  payableAccountId: string;
  taxAccountId: string | null;
  iepsAccountId?: string | null;
  isrWithheldAccountId?: string | null;
  ivaWithheldAccountId?: string | null;
  costCenterId: string | null;
  memo: string;
}): ServiceOrderJournalLine[] {
  const subtotal = assertCents(input.subtotalCents);
  const tax = assertCents(input.taxCents);
  const ieps = assertCents(input.iepsCents ?? 0);
  const isrWithheld = assertCents(input.isrWithheldCents ?? 0);
  const ivaWithheld = assertCents(input.ivaWithheldCents ?? 0);
  const total = assertCents(input.totalCents);
  if (total <= 0) throw new RangeError("El total de la orden de servicio debe ser positivo.");
  if (subtotal <= 0) throw new RangeError("El subtotal de la orden de servicio debe ser positivo.");
  if (subtotal + tax + ieps - isrWithheld - ivaWithheld !== total) {
    throw new RangeError("El desglose fiscal (subtotal + IVA + IEPS - retenciones) de la orden de servicio no coincide con el total.");
  }
  if (tax > 0 && !input.taxAccountId) {
    throw new RangeError("Falta cuenta contable de IVA acreditable / por acreditar para reconocer la orden de servicio.");
  }
  if (ieps > 0 && !input.iepsAccountId) {
    throw new RangeError("Falta cuenta contable de IEPS para reconocer la orden de servicio.");
  }
  if (isrWithheld > 0 && !input.isrWithheldAccountId) {
    throw new RangeError("Falta cuenta contable de retención de ISR por pagar para reconocer la orden de servicio.");
  }
  if (ivaWithheld > 0 && !input.ivaWithheldAccountId) {
    throw new RangeError("Falta cuenta contable de retención de IVA por pagar para reconocer la orden de servicio.");
  }

  const lines: ServiceOrderJournalLine[] = [
    {
      accountId: input.expenseAccountId,
      costCenterId: input.costCenterId,
      debitCents: subtotal,
      creditCents: 0,
      memo: input.memo,
    },
  ];
  if (tax > 0 && input.taxAccountId) {
    lines.push({
      accountId: input.taxAccountId,
      costCenterId: null,
      debitCents: tax,
      creditCents: 0,
      memo: `IVA por acreditar · ${input.memo}`.slice(0, 200),
    });
  }
  if (ieps > 0 && input.iepsAccountId) {
    lines.push({
      accountId: input.iepsAccountId,
      costCenterId: null,
      debitCents: ieps,
      creditCents: 0,
      memo: `IEPS · ${input.memo}`.slice(0, 200),
    });
  }
  lines.push({
    accountId: input.payableAccountId,
    costCenterId: null,
    debitCents: 0,
    creditCents: total,
    memo: input.memo,
  });
  if (isrWithheld > 0 && input.isrWithheldAccountId) {
    lines.push({
      accountId: input.isrWithheldAccountId,
      costCenterId: null,
      debitCents: 0,
      creditCents: isrWithheld,
      memo: `Retención ISR · ${input.memo}`.slice(0, 200),
    });
  }
  if (ivaWithheld > 0 && input.ivaWithheldAccountId) {
    lines.push({
      accountId: input.ivaWithheldAccountId,
      costCenterId: null,
      debitCents: 0,
      creditCents: ivaWithheld,
      memo: `Retención IVA · ${input.memo}`.slice(0, 200),
    });
  }
  return lines;
}

/**
 * Construye líneas de partida doble para la liquidación en Tesorería de una Orden
 * de Servicio: Cargo a Proveedores por pagar / Abono a cuenta bancaria propia.
 */
export function buildServiceOrderPaymentLines(input: {
  amountCents: number;
  payableAccountId: string;
  paymentSourceAccountId: string;
  memo: string;
}): ServiceOrderJournalLine[] {
  const amount = assertCents(input.amountCents);
  if (amount <= 0) throw new RangeError("El importe del pago de la orden de servicio debe ser positivo.");
  return [
    {
      accountId: input.payableAccountId,
      costCenterId: null,
      debitCents: amount,
      creditCents: 0,
      memo: input.memo,
    },
    {
      accountId: input.paymentSourceAccountId,
      costCenterId: null,
      debitCents: 0,
      creditCents: amount,
      memo: input.memo,
    },
  ];
}

async function isPeriodClosedIn(tx: Tx, companyId: string, date: string): Promise<boolean> {
  const [closed] = await tx
    .select({ id: financialPeriods.id })
    .from(financialPeriods)
    .where(
      and(
        eq(financialPeriods.companyId, companyId),
        eq(financialPeriods.year, Number(date.slice(0, 4))),
        eq(financialPeriods.month, Number(date.slice(5, 7))),
        eq(financialPeriods.status, "CLOSED"),
      ),
    )
    .limit(1);
  return Boolean(closed);
}

async function existingJournalIn(
  tx: Tx,
  companyId: string,
  sourceType: string,
  sourceId: string,
  eventType: string,
) {
  const [journal] = await tx
    .select()
    .from(accountingJournals)
    .where(
      and(
        eq(accountingJournals.companyId, companyId),
        eq(accountingJournals.sourceType, sourceType),
        eq(accountingJournals.sourceId, sourceId),
        eq(accountingJournals.eventType, eventType),
        eq(accountingJournals.sourceVersion, 1),
      ),
    )
    .limit(1);
  return journal ?? null;
}

/**
 * Captura y publica (o deja pendiente en outbox) el reconocimiento contable de una
 * Orden de Servicio cerrada con CFDI `SERVICE_ORDER`.
 */
export async function captureServiceOrderRecognitionIn(
  tx: Tx,
  companyId: string,
  actorId: string,
  serviceOrderId: string,
) {
  if (!isAccountingPostingEnabled()) {
    return { journal: null, reason: "La contabilización automática aún no está habilitada." };
  }
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`${companyId}:service_order:${serviceOrderId}`}, 618))`,
  );

  const [order] = await tx
    .select()
    .from(serviceOrders)
    .where(and(eq(serviceOrders.companyId, companyId), eq(serviceOrders.id, serviceOrderId)))
    .limit(1);
  if (!order) return { journal: null, reason: "La orden de servicio no existe en esta empresa." };

  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, companyId),
        eq(invoices.serviceOrderId, order.id),
        eq(invoices.destination, "SERVICE_ORDER"),
      ),
    )
    .limit(1);

  const accountingDate =
    (order.conformitySignedAt ? order.conformitySignedAt.toISOString().slice(0, 10) : null) ??
    (invoice?.fecha ? invoice.fecha.slice(0, 10) : new Date().toISOString().slice(0, 10));

  const fact = {
    companyId,
    actorId,
    branchId: order.branchId,
    sourceType: "SERVICE_ORDER",
    sourceId: order.id,
    eventType: SERVICE_ORDER_SOURCES.SERVICE_ORDER,
    accountingDate,
  };
  await recordAccountingEventIn(tx, fact);

  const result = await recognizeServiceOrderIn(tx, companyId, actorId, order, invoice ?? null, accountingDate);
  await finishAccountingEventIn(tx, fact, result);
  return result;
}

async function recognizeServiceOrderIn(
  tx: Tx,
  companyId: string,
  actorId: string,
  order: typeof serviceOrders.$inferSelect,
  invoice: typeof invoices.$inferSelect | null,
  accountingDate: string,
) {
  const existing = await existingJournalIn(
    tx,
    companyId,
    "SERVICE_ORDER",
    order.id,
    SERVICE_ORDER_SOURCES.SERVICE_ORDER,
  );
  if (existing) return { journal: existing, reason: null as string | null };

  if (order.status !== "CLOSED") {
    return { journal: null, reason: "La orden de servicio aún no está cerrada con conformidad firmada." };
  }
  if (!invoice || invoice.satStatus === "CANCELADO") {
    return { journal: null, reason: "La orden de servicio no tiene un CFDI vigente asociado." };
  }

  const [linkedExp] = await tx
    .select({ id: operatingExpenses.id })
    .from(operatingExpenses)
    .where(and(eq(operatingExpenses.companyId, companyId), eq(operatingExpenses.invoiceId, invoice.id)))
    .limit(1);
  if (linkedExp) {
    return { journal: null, reason: "El CFDI de esta orden ya respalda un gasto operativo (evita doble póliza)." };
  }

  if (await isPeriodClosedIn(tx, companyId, accountingDate)) {
    return { journal: null, reason: `El periodo ${accountingDate.slice(0, 7)} está cerrado.` };
  }

  const preview = await resolveRuleIn(tx, companyId, SERVICE_ORDER_SOURCES.SERVICE_ORDER, accountingDate);
  const blocker = ruleBlockerMessage(preview);
  if (blocker || !preview.rule) {
    return { journal: null, reason: blocker ?? "Falta regla contable para SERVICE_ORDER_RECOGNIZED." };
  }

  const entryByRole = new Map(preview.entries.map((e) => [e.role, e]));
  let expenseAccountId = entryByRole.get("EXPENSE")?.accountId ?? null;
  if (order.costCenterId) {
    const [ccLink] = await tx
      .select({ accountId: accountingSourceLinks.accountId })
      .from(accountingSourceLinks)
      .where(
        and(
          eq(accountingSourceLinks.companyId, companyId),
          eq(accountingSourceLinks.costCenterId, order.costCenterId),
        ),
      )
      .limit(1);
    if (ccLink?.accountId) expenseAccountId = ccLink.accountId;
  }

  const payableAccountId = entryByRole.get("PAYABLE")?.accountId ?? null;
  const taxAccountId = resolveTaxRoleEntry(preview.entries, "RECOVERABLE_TAX_PENDING", "RECOVERABLE_TAX").entry?.accountId ?? null;
  const iepsAccountId = entryByRole.get("IEPS_EXPENSE")?.accountId ?? null;
  const isrWithheldAccountId = entryByRole.get("ISR_WITHHELD_PAYABLE")?.accountId ?? null;
  const ivaWithheldAccountId = entryByRole.get("IVA_WITHHELD_PAYABLE")?.accountId ?? null;
  if (!expenseAccountId || !payableAccountId) {
    return { journal: null, reason: "La regla SERVICE_ORDER_RECOGNIZED requiere roles EXPENSE y PAYABLE." };
  }

  const iepsCents = invoice.iepsCents || order.iepsCents || 0;
  const isrWithheldCents = invoice.isrWithheldCents || order.isrWithheldCents || 0;
  const ivaWithheldCents = invoice.ivaWithheldCents || order.ivaWithheldCents || 0;
  const subtotalCents = invoice.subtotal > 0 ? invoice.subtotal : invoice.total;
  const taxCents =
    invoice.taxAmount > 0
      ? invoice.taxAmount
      : invoice.subtotal > 0
        ? Math.max(0, invoice.total - invoice.subtotal - iepsCents + isrWithheldCents + ivaWithheldCents)
        : 0;
  const memo = `OS ${order.folio}${order.scope ? `: ${order.scope}` : ""}`.trim().slice(0, 200);

  let lines: ServiceOrderJournalLine[];
  try {
    lines = buildServiceOrderRecognitionLines({
      subtotalCents,
      taxCents,
      iepsCents,
      isrWithheldCents,
      ivaWithheldCents,
      totalCents: invoice.total,
      expenseAccountId,
      payableAccountId,
      taxAccountId,
      iepsAccountId,
      isrWithheldAccountId,
      ivaWithheldAccountId,
      costCenterId: order.costCenterId ?? null,
      memo,
    });
  } catch (err) {
    return { journal: null, reason: err instanceof Error ? err.message : "Importes inválidos en CFDI de OS." };
  }

  const legalEntityId = await resolveLegalEntityForBranchIn(tx, companyId, order.branchId);
  const [draft] = await tx
    .insert(accountingJournals)
    .values({
      companyId,
      accountingDate,
      businessDate: accountingDate,
      description: `Orden de servicio reconocida: ${order.folio}`.slice(0, 500),
      currency: "MXN",
      branchId: order.branchId,
      legalEntityId,
      sourceType: "SERVICE_ORDER",
      sourceId: order.id,
      sourceVersion: 1,
      eventType: SERVICE_ORDER_SOURCES.SERVICE_ORDER,
      ruleId: preview.rule.id,
      ruleVersion: preview.rule.version,
      createdBy: actorId,
      updatedBy: actorId,
    })
    .returning();
  if (!draft) throw ApiError.internal("No se pudo crear la póliza de orden de servicio.");

  await insertJournalLines(tx, companyId, draft.id, lines);
  const posted = await postInTransaction(
    tx,
    companyId,
    actorId,
    draft.id,
    draft.version,
    "Reconocimiento automático de orden de servicio cerrada.",
  );
  await attachJournalCfdisIn(tx, companyId, posted.id, [{
    cfdiUuid: invoice.uuid,
    rfcEmisor: invoice.rfcEmisor,
    rfcReceptor: invoice.rfcReceptor,
    totalCents: invoice.total,
    currency: invoice.currency,
    sourceTable: "invoices",
    sourceRecordId: invoice.id,
  }]);
  return { journal: posted, reason: null as string | null };
}

/**
 * Captura y publica la póliza de pago al liquidarse (`CONFIRMED`) una partida
 * `SERVICE_ORDER` dentro de una Corrida de Pago.
 */
export async function captureServiceOrderPaymentIn(
  tx: Tx,
  companyId: string,
  actorId: string,
  paymentRunItemId: string,
) {
  const [item] = await tx
    .select()
    .from(paymentRunItems)
    .where(eq(paymentRunItems.id, paymentRunItemId))
    .limit(1);
  if (!item || item.itemType !== "SERVICE_ORDER") {
    throw ApiError.notFound("Partida de orden de servicio no encontrada.");
  }

  const [run] = await tx
    .select()
    .from(paymentRuns)
    .where(and(eq(paymentRuns.id, item.paymentRunId), eq(paymentRuns.companyId, companyId)))
    .limit(1);
  if (!run) throw ApiError.notFound("Corrida de pago no encontrada.");

  const [order] = await tx
    .select()
    .from(serviceOrders)
    .where(and(eq(serviceOrders.id, item.referenceId), eq(serviceOrders.companyId, companyId)))
    .limit(1);
  if (!order) throw ApiError.notFound("Orden de servicio no encontrada.");

  await tx
    .update(invoices)
    .set({ paymentStatus: "PAID", paidAt: item.settledAt ?? new Date(), paidBy: actorId, updatedAt: new Date() })
    .where(
      and(
        eq(invoices.companyId, companyId),
        eq(invoices.destination, "SERVICE_ORDER"),
        eq(invoices.serviceOrderId, order.id),
      ),
    );

  if (!isAccountingPostingEnabled()) {
    return { journal: null, reason: "La contabilización automática aún no está habilitada." };
  }

  // Asegurar reconocimiento previo si no existe todavía.
  await captureServiceOrderRecognitionIn(tx, companyId, actorId, order.id);

  const paidDate = (item.settledAt ?? new Date()).toISOString().slice(0, 10);
  const fact = {
    companyId,
    actorId,
    branchId: order.branchId,
    sourceType: "SERVICE_ORDER_PAYMENT",
    sourceId: item.id,
    eventType: SERVICE_ORDER_SOURCES.SERVICE_ORDER_PAYMENT,
    accountingDate: paidDate,
  };
  await recordAccountingEventIn(tx, fact);

  const result = await postServiceOrderPaymentInternal(tx, companyId, actorId, item, run, order, paidDate);
  await finishAccountingEventIn(tx, fact, result);
  return result;
}

async function postServiceOrderPaymentInternal(
  tx: Tx,
  companyId: string,
  actorId: string,
  item: typeof paymentRunItems.$inferSelect,
  run: typeof paymentRuns.$inferSelect,
  order: typeof serviceOrders.$inferSelect,
  paidDate: string,
) {
  const existing = await existingJournalIn(
    tx,
    companyId,
    "SERVICE_ORDER_PAYMENT",
    item.id,
    SERVICE_ORDER_SOURCES.SERVICE_ORDER_PAYMENT,
  );
  if (existing) return { journal: existing, reason: null as string | null };

  if (await isPeriodClosedIn(tx, companyId, paidDate)) {
    return { journal: null, reason: `El periodo ${paidDate.slice(0, 7)} está cerrado.` };
  }

  const preview = await resolveRuleIn(tx, companyId, SERVICE_ORDER_SOURCES.SERVICE_ORDER_PAYMENT, paidDate);
  const blocker = ruleBlockerMessage(preview);
  if (blocker || !preview.rule) {
    return { journal: null, reason: blocker ?? "Falta regla contable para SERVICE_ORDER_PAID." };
  }

  const entryByRole = new Map(preview.entries.map((e) => [e.role, e]));
  const payableAccountId = entryByRole.get("PAYABLE")?.accountId ?? null;
  let paymentSourceAccountId = entryByRole.get("PAYMENT_SOURCE")?.accountId ?? null;

  if (run.sourceBankAccountId) {
    const [bankLink] = await tx
      .select({ accountId: accountingSourceLinks.accountId })
      .from(accountingSourceLinks)
      .where(
        and(
          eq(accountingSourceLinks.companyId, companyId),
          eq(accountingSourceLinks.bankAccountId, run.sourceBankAccountId),
        ),
      )
      .limit(1);
    if (bankLink?.accountId) paymentSourceAccountId = bankLink.accountId;
  }

  if (!payableAccountId || !paymentSourceAccountId) {
    return { journal: null, reason: "La regla SERVICE_ORDER_PAID requiere roles PAYABLE y PAYMENT_SOURCE." };
  }

  const [linkedInvoice] = await tx
    .select({
      id: invoices.id,
      uuid: invoices.uuid,
      rfcEmisor: invoices.rfcEmisor,
      rfcReceptor: invoices.rfcReceptor,
      subtotal: invoices.subtotal,
      taxAmount: invoices.taxAmount,
      total: invoices.total,
      currency: invoices.currency,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, companyId),
        eq(invoices.destination, "SERVICE_ORDER"),
        eq(invoices.serviceOrderId, order.id),
      ),
    )
    .limit(1);

  const memo = `Pago OS ${order.folio}${item.settlementReference ? ` · Ref ${item.settlementReference}` : ""}`
    .trim()
    .slice(0, 200);
  const lines = buildServiceOrderPaymentLines({
    amountCents: item.amountCents,
    payableAccountId,
    paymentSourceAccountId,
    memo,
  });

  // Cash-basis VAT reclassification on service order payment
  const taxPaidEntry = entryByRole.get("RECOVERABLE_TAX_PAID");
  const taxPendingEntry = entryByRole.get("RECOVERABLE_TAX_PENDING");
  if (linkedInvoice && taxPaidEntry && taxPendingEntry) {
    const invoiceTaxCents =
      linkedInvoice.taxAmount > 0
        ? linkedInvoice.taxAmount
        : linkedInvoice.subtotal > 0
          ? Math.max(0, linkedInvoice.total - linkedInvoice.subtotal)
          : 0;
    if (invoiceTaxCents > 0 && linkedInvoice.total > 0) {
      const reclassifyCents = proratedTaxReclassificationCents({
        totalPayableCents: linkedInvoice.total,
        totalTaxCents: invoiceTaxCents,
        previouslyPaidCents: 0,
        previouslyReclassifiedTaxCents: 0,
        paymentAmountCents: Math.min(item.amountCents, linkedInvoice.total),
      });
      if (reclassifyCents > 0) {
        lines.push(
          {
            accountId: taxPaidEntry.accountId,
            costCenterId: taxPaidEntry.costCenterId ?? null,
            debitCents: reclassifyCents,
            creditCents: 0,
            memo: "SERVICE_ORDER:RECOVERABLE_TAX_PAID",
          },
          {
            accountId: taxPendingEntry.accountId,
            costCenterId: taxPendingEntry.costCenterId ?? null,
            debitCents: 0,
            creditCents: reclassifyCents,
            memo: "SERVICE_ORDER:RECOVERABLE_TAX_PENDING",
          },
        );
      }
    }
  }

  const paymentLegalEntityId = await resolveLegalEntityForBranchIn(tx, companyId, order.branchId);
  if (run?.sourceBankAccountId) {
    const bankEntityId = await resolveLegalEntityForBankAccountIn(tx, companyId, run.sourceBankAccountId);
    if (bankEntityId && bankEntityId !== paymentLegalEntityId) {
      return {
        journal: null,
        reason: "La cuenta bancaria de origen pertenece a una razón social (RFC) distinta a la sucursal de la orden de servicio.",
      };
    }
  }
  const [draft] = await tx
    .insert(accountingJournals)
    .values({
      companyId,
      accountingDate: paidDate,
      businessDate: paidDate,
      description: `Pago de orden de servicio: ${order.folio}`.slice(0, 500),
      currency: "MXN",
      branchId: order.branchId,
      legalEntityId: paymentLegalEntityId,
      sourceType: "SERVICE_ORDER_PAYMENT",
      sourceId: item.id,
      sourceVersion: 1,
      eventType: SERVICE_ORDER_SOURCES.SERVICE_ORDER_PAYMENT,
      ruleId: preview.rule.id,
      ruleVersion: preview.rule.version,
      createdBy: actorId,
      updatedBy: actorId,
    })
    .returning();
  if (!draft) throw ApiError.internal("No se pudo crear la póliza de pago de orden de servicio.");

  await insertJournalLines(tx, companyId, draft.id, lines);
  const posted = await postInTransaction(
    tx,
    companyId,
    actorId,
    draft.id,
    draft.version,
    "Pago liquidado de orden de servicio en tesorería.",
  );
  if (linkedInvoice) {
    await attachJournalCfdisIn(tx, companyId, posted.id, [{
      cfdiUuid: linkedInvoice.uuid,
      rfcEmisor: linkedInvoice.rfcEmisor,
      rfcReceptor: linkedInvoice.rfcReceptor,
      totalCents: linkedInvoice.total,
      currency: linkedInvoice.currency,
      sourceTable: "invoices",
      sourceRecordId: linkedInvoice.id,
    }]);
  }
  return { journal: posted, reason: null as string | null };
}

export async function postServiceOrderEventIn(tx: Tx, event: EventRow) {
  if (event.sourceType === "SERVICE_ORDER") {
    return captureServiceOrderRecognitionIn(tx, event.companyId, event.actorId, event.sourceId);
  }
  if (event.sourceType === "SERVICE_ORDER_PAYMENT") {
    return captureServiceOrderPaymentIn(tx, event.companyId, event.actorId, event.sourceId);
  }
  return { journal: null, reason: "Tipo de evento de orden de servicio no soportado." };
}
