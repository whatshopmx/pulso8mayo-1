import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { z, ZodError } from "zod";
import { ApiError, isApiError } from "@/lib/api/error";
import {
  accountingEmployerTaxFacts,
  accountingEvents,
  accountingJournals,
  accountingSourceLinks,
  branches,
  companyBankAccounts,
  financialPeriods,
  users,
} from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { hasPermission, type Role } from "@/lib/permissions";
import { getRoleScope } from "@/lib/rbac/resource-scope";
import { assertCents, MAX_CENTS, sumCents, type JournalSideLine } from "./amounts";
import { monthBounds } from "./close-service";
import { finishAccountingEventIn, recordAccountingEventIn } from "./event-store";
import { insertJournalLines, postInTransaction } from "./journal-service";
import { resolveRuleIn, ruleBlockerMessage } from "./mapping-service";
import { resolveLegalEntityForBankAccountIn, resolveLegalEntityForBranchIn } from "./legal-entity-service";

export const EMPLOYER_TAX_SOURCES = {
  EMPLOYER_TAX_PROVISION: "PAYROLL_EMPLOYER_PROVISION",
  EMPLOYER_TAX_PAYMENT: "EMPLOYER_TAX_PAID",
} as const;

export type EmployerTaxRole =
  | "IMSS_EMPLOYER_EXPENSE"
  | "INFONAVIT_EXPENSE"
  | "ISN_EXPENSE"
  | "IMSS_PAYABLE"
  | "INFONAVIT_PAYABLE"
  | "ISN_PAYABLE"
  | "PAYMENT_SOURCE";

export interface EmployerTaxContext {
  companyId: string;
  actorId: string;
  role: Role;
}

type Tx = Parameters<Parameters<typeof withCompanyContext>[1]>[0];
type EventRow = typeof accountingEvents.$inferSelect;

const day = z.iso.date().refine(v => v >= "0001-01-01", "Fecha inválida.");
const cents = z.number().int().min(0).max(MAX_CENTS);

export const employerTaxProvisionSchema = z
  .object({
    branchId: z.uuid(),
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    accountingDate: day.optional(),
    sourceDocumentRef: z.string().trim().min(3).max(160),
    imssEmployerCents: cents.default(0),
    rcvCents: cents.default(0),
    infonavitEmployerCents: cents.default(0),
    isnCents: cents.default(0),
  })
  .strict()
  .refine(
    v => v.imssEmployerCents + v.rcvCents + v.infonavitEmployerCents + v.isnCents > 0,
    "Captura al menos un importe documentado positivo (IMSS, RCV, INFONAVIT o ISN).",
  );

export const employerTaxPaymentSchema = z
  .object({
    factId: z.uuid(),
    paidAt: day,
    paymentBankAccountId: z.uuid(),
    paymentReference: z.string().trim().min(3).max(160),
  })
  .strict();

/** Pure double-entry plan for documented monthly employer social security charges (SUA / IDSE / ISN). */
export function buildEmployerTaxProvisionPlan(input: {
  imssEmployerCents: number;
  rcvCents: number;
  infonavitEmployerCents: number;
  isnCents: number;
}): (JournalSideLine & { role: EmployerTaxRole })[] {
  const imss = assertCents(input.imssEmployerCents);
  const rcv = assertCents(input.rcvCents);
  const infonavit = assertCents(input.infonavitEmployerCents);
  const isn = assertCents(input.isnCents);
  const total = sumCents([imss, rcv, infonavit, isn]);
  if (total <= 0) throw new RangeError("La provisión patronal debe tener un importe positivo.");

  const lines: (JournalSideLine & { role: EmployerTaxRole })[] = [];
  const add = (role: EmployerTaxRole, amount: number, debit: boolean) => {
    if (amount > 0) lines.push({ role, debitCents: debit ? amount : 0, creditCents: debit ? 0 : amount });
  };

  // Debits: documented employer expense
  add("IMSS_EMPLOYER_EXPENSE", sumCents([imss, rcv]), true);
  add("INFONAVIT_EXPENSE", infonavit, true);
  add("ISN_EXPENSE", isn, true);

  // Credits: liabilities payable (IMSS monthly; RCV + INFONAVIT 5% bimestral; ISN state monthly)
  add("IMSS_PAYABLE", imss, false);
  add("INFONAVIT_PAYABLE", sumCents([rcv, infonavit]), false);
  add("ISN_PAYABLE", isn, false);

  return lines;
}

/** Pure double-entry plan for treasury payment of documented employer social security liabilities. */
export function buildEmployerTaxPaymentPlan(input: {
  imssEmployerCents: number;
  rcvCents: number;
  infonavitEmployerCents: number;
  isnCents: number;
}): (JournalSideLine & { role: EmployerTaxRole })[] {
  const imss = assertCents(input.imssEmployerCents);
  const rcv = assertCents(input.rcvCents);
  const infonavit = assertCents(input.infonavitEmployerCents);
  const isn = assertCents(input.isnCents);
  const total = sumCents([imss, rcv, infonavit, isn]);
  if (total <= 0) throw new RangeError("El pago patronal debe tener un importe positivo.");

  const lines: (JournalSideLine & { role: EmployerTaxRole })[] = [];
  const add = (role: EmployerTaxRole, amount: number, debit: boolean) => {
    if (amount > 0) lines.push({ role, debitCents: debit ? amount : 0, creditCents: debit ? 0 : amount });
  };

  add("IMSS_PAYABLE", imss, true);
  add("INFONAVIT_PAYABLE", sumCents([rcv, infonavit]), true);
  add("ISN_PAYABLE", isn, true);
  add("PAYMENT_SOURCE", total, false);

  return lines;
}

async function authorizeActor(tx: Tx, ctx: EmployerTaxContext, action: "read" | "publish") {
  if (!hasPermission(ctx.role, "accounting", action)) {
    throw ApiError.forbidden("No tienes permiso para operar provisiones de carga patronal.");
  }
  if (action === "publish" && getRoleScope(ctx.role) !== "COMPANY") {
    throw ApiError.forbidden("Registrar o pagar carga patronal requiere alcance de empresa.");
  }
  const [actor] = await tx
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, ctx.actorId),
        eq(users.companyId, ctx.companyId),
        eq(users.role, ctx.role),
        eq(users.active, true),
        isNull(users.deletedAt),
      ),
    )
    .limit(1);
  if (!actor) throw ApiError.forbidden("El actor no está activo en esta empresa.");
  return actor;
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

export async function postEmployerTaxEventIn(tx: Tx, event: EventRow) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${event.companyId}, 619))`);
  if (event.status === "POSTED" && event.journalId) {
    return { journal: { id: event.journalId }, reason: null as string | null };
  }
  const pending = async (reason: string) => {
    const res = { journal: null, reason };
    await finishAccountingEventIn(tx, event, res);
    return res;
  };

  const [fact] = await tx
    .select()
    .from(accountingEmployerTaxFacts)
    .where(
      and(
        eq(accountingEmployerTaxFacts.companyId, event.companyId),
        eq(accountingEmployerTaxFacts.id, event.sourceId),
      ),
    )
    .limit(1);
  if (!fact || !event.accountingDate) {
    return pending("No existe el registro documentado de carga patronal.");
  }

  if (await isPeriodClosedIn(tx, event.companyId, event.accountingDate)) {
    return pending(`El periodo ${event.accountingDate.slice(0, 7)} está cerrado.`);
  }

  const isPayment = event.eventType === EMPLOYER_TAX_SOURCES.EMPLOYER_TAX_PAYMENT;
  const plan = isPayment
    ? buildEmployerTaxPaymentPlan(fact)
    : buildEmployerTaxProvisionPlan(fact);

  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${event.companyId}, 505))`);
  const rule = await resolveRuleIn(tx, event.companyId, event.eventType, event.accountingDate);
  const blocker = ruleBlockerMessage(rule);
  if (blocker || !rule.rule) {
    return pending(blocker ?? `Falta regla contable vigente para ${event.eventType}.`);
  }

  const lines: Parameters<typeof insertJournalLines>[3] = [];
  for (const item of plan) {
    let accountId = rule.entries.find(e => e.role === item.role)?.accountId;
    let costCenterId = rule.entries.find(e => e.role === item.role)?.costCenterId ?? null;

    if (isPayment && item.role === "PAYMENT_SOURCE" && fact.paymentBankAccountId) {
      const [bank] = await tx
        .select({ accountId: accountingSourceLinks.accountId })
        .from(companyBankAccounts)
        .innerJoin(
          accountingSourceLinks,
          and(
            eq(accountingSourceLinks.companyId, event.companyId),
            eq(accountingSourceLinks.bankAccountId, companyBankAccounts.id),
          ),
        )
        .where(
          and(
            eq(companyBankAccounts.companyId, event.companyId),
            eq(companyBankAccounts.id, fact.paymentBankAccountId),
            eq(companyBankAccounts.active, true),
            eq(companyBankAccounts.currency, "MXN"),
          ),
        )
        .limit(1);
      if (bank?.accountId) {
        accountId = bank.accountId;
        costCenterId = null;
      }
    }

    if (!accountId) {
      return pending(`Falta cuenta contable explícita para el rol ${item.role} en ${event.eventType}.`);
    }

    lines.push({
      accountId,
      costCenterId,
      debitCents: item.debitCents,
      creditCents: item.creditCents,
      memo: `${isPayment ? "Pago" : "Provisión"} carga patronal ${fact.year}-${String(fact.month).padStart(2, "0")} (${fact.sourceDocumentRef})`.slice(0, 200),
    });
  }

  const legalEntityId = await resolveLegalEntityForBranchIn(tx, event.companyId, fact.branchId);
  if (isPayment && fact.paymentBankAccountId) {
    const bankEntityId = await resolveLegalEntityForBankAccountIn(tx, event.companyId, fact.paymentBankAccountId);
    if (bankEntityId && bankEntityId !== legalEntityId) {
      return pending("La cuenta bancaria del pago pertenece a una razón social (RFC) distinta a la sucursal de la carga patronal.");
    }
  }
  const [draft] = await tx
    .insert(accountingJournals)
    .values({
      companyId: event.companyId,
      branchId: fact.branchId,
      legalEntityId,
      accountingDate: event.accountingDate,
      businessDate: event.accountingDate,
      description: `${isPayment ? "Pago carga patronal" : "Provisión carga patronal"} ${fact.year}-${String(fact.month).padStart(2, "0")} · ${fact.sourceDocumentRef}`.slice(0, 500),
      currency: "MXN",
      sourceType: event.sourceType,
      sourceId: event.sourceId,
      sourceVersion: 1,
      eventType: event.eventType,
      ruleId: rule.rule.id,
      ruleVersion: rule.rule.version,
      createdBy: event.actorId,
      updatedBy: event.actorId,
    })
    .returning();
  if (!draft) throw ApiError.internal("No se pudo crear la póliza de carga patronal.");

  await insertJournalLines(tx, event.companyId, draft.id, lines);
  const journal = await postInTransaction(
    tx,
    event.companyId,
    event.actorId,
    draft.id,
    draft.version,
    isPayment
      ? `Pago documentado de carga patronal (${fact.paymentReference ?? fact.sourceDocumentRef}).`
      : `Provisión documentada SUA/IDSE/ISN (${fact.sourceDocumentRef}).`,
  );

  await tx
    .update(accountingEmployerTaxFacts)
    .set(
      isPayment
        ? { paymentJournalId: journal.id, status: "PAID", updatedAt: new Date() }
        : { provisionJournalId: journal.id, updatedAt: new Date() },
    )
    .where(and(eq(accountingEmployerTaxFacts.companyId, event.companyId), eq(accountingEmployerTaxFacts.id, fact.id)));

  await finishAccountingEventIn(tx, event, { journal, reason: null });
  return { journal, reason: null as string | null };
}

export async function recordEmployerTaxProvision(
  ctx: EmployerTaxContext,
  rawInput: z.input<typeof employerTaxProvisionSchema>,
) {
  try {
    const input = employerTaxProvisionSchema.parse(rawInput);
    const totalCents = sumCents([
      input.imssEmployerCents,
      input.rcvCents,
      input.infonavitEmployerCents,
      input.isnCents,
    ]);
    const accountingDate = input.accountingDate ?? monthBounds(input.year, input.month).periodEnd;

    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeActor(tx, ctx, "publish");
      const [branch] = await tx
        .select({
          id: branches.id,
          imssRegistroPatronal: branches.imssRegistroPatronal,
          ownershipType: branches.ownershipType,
        })
        .from(branches)
        .where(and(eq(branches.companyId, ctx.companyId), eq(branches.id, input.branchId), eq(branches.active, true)))
        .limit(1);
      if (!branch) throw ApiError.notFound("Sucursal no encontrada o inactiva.");
      if (branch.ownershipType !== "OWNED") {
        throw ApiError.conflict("La carga patronal solo puede registrarse en sucursales propias.");
      }

      const [existing] = await tx
        .select()
        .from(accountingEmployerTaxFacts)
        .where(
          and(
            eq(accountingEmployerTaxFacts.companyId, ctx.companyId),
            eq(accountingEmployerTaxFacts.branchId, input.branchId),
            eq(accountingEmployerTaxFacts.year, input.year),
            eq(accountingEmployerTaxFacts.month, input.month),
            eq(accountingEmployerTaxFacts.sourceDocumentRef, input.sourceDocumentRef),
          ),
        )
        .limit(1);

      let fact = existing;
      if (!fact) {
        const [inserted] = await tx
          .insert(accountingEmployerTaxFacts)
          .values({
            companyId: ctx.companyId,
            branchId: input.branchId,
            imssRegistroPatronal: branch.imssRegistroPatronal ?? null,
            year: input.year,
            month: input.month,
            accountingDate,
            sourceDocumentRef: input.sourceDocumentRef,
            imssEmployerCents: input.imssEmployerCents,
            rcvCents: input.rcvCents,
            infonavitEmployerCents: input.infonavitEmployerCents,
            isnCents: input.isnCents,
            totalCents,
            status: "PROVISIONED",
            declaredBy: ctx.actorId,
          })
          .returning();
        fact = inserted;
      }

      const identity = {
        companyId: ctx.companyId,
        actorId: ctx.actorId,
        branchId: fact.branchId,
        sourceType: "EMPLOYER_TAX_PROVISION",
        sourceId: fact.id,
        eventType: EMPLOYER_TAX_SOURCES.EMPLOYER_TAX_PROVISION,
        sourceVersion: 1,
        accountingDate: fact.accountingDate,
      };
      await recordAccountingEventIn(tx, identity);
      const [event] = await tx
        .select()
        .from(accountingEvents)
        .where(
          and(
            eq(accountingEvents.companyId, ctx.companyId),
            eq(accountingEvents.sourceType, identity.sourceType),
            eq(accountingEvents.sourceId, identity.sourceId),
            eq(accountingEvents.eventType, identity.eventType),
            eq(accountingEvents.sourceVersion, 1),
          ),
        )
        .limit(1);

      if (event && !fact.provisionEventId) {
        await tx
          .update(accountingEmployerTaxFacts)
          .set({ provisionEventId: event.id, updatedAt: new Date() })
          .where(eq(accountingEmployerTaxFacts.id, fact.id));
      }

      const posted = event ? await postEmployerTaxEventIn(tx, event) : { journal: null, reason: "Evento no encontrado." };
      return { fact, ...posted };
    });
  } catch (error) {
    if (isApiError(error)) throw error;
    if (error instanceof ZodError) throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa los datos de carga patronal.");
    throw ApiError.internal("No se pudo registrar la provisión de carga patronal.");
  }
}

export async function recordEmployerTaxPayment(
  ctx: EmployerTaxContext,
  rawInput: z.input<typeof employerTaxPaymentSchema>,
) {
  try {
    const input = employerTaxPaymentSchema.parse(rawInput);
    return await withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
      await authorizeActor(tx, ctx, "publish");
      const [fact] = await tx
        .select()
        .from(accountingEmployerTaxFacts)
        .where(and(eq(accountingEmployerTaxFacts.companyId, ctx.companyId), eq(accountingEmployerTaxFacts.id, input.factId)))
        .limit(1);
      if (!fact) throw ApiError.notFound("Provisión de carga patronal no encontrada.");
      if (!fact.provisionJournalId) {
        throw ApiError.conflict("La provisión debe estar contabilizada (POSTED) antes de registrar su pago.");
      }

      await tx
        .update(accountingEmployerTaxFacts)
        .set({
          paidAt: input.paidAt,
          paymentBankAccountId: input.paymentBankAccountId,
          paymentReference: input.paymentReference,
          updatedAt: new Date(),
        })
        .where(eq(accountingEmployerTaxFacts.id, fact.id));

      const identity = {
        companyId: ctx.companyId,
        actorId: ctx.actorId,
        branchId: fact.branchId,
        sourceType: "EMPLOYER_TAX_PAYMENT",
        sourceId: fact.id,
        eventType: EMPLOYER_TAX_SOURCES.EMPLOYER_TAX_PAYMENT,
        sourceVersion: 1,
        accountingDate: input.paidAt,
      };
      await recordAccountingEventIn(tx, identity);
      const [event] = await tx
        .select()
        .from(accountingEvents)
        .where(
          and(
            eq(accountingEvents.companyId, ctx.companyId),
            eq(accountingEvents.sourceType, identity.sourceType),
            eq(accountingEvents.sourceId, identity.sourceId),
            eq(accountingEvents.eventType, identity.eventType),
            eq(accountingEvents.sourceVersion, 1),
          ),
        )
        .limit(1);

      if (event && !fact.paymentEventId) {
        await tx
          .update(accountingEmployerTaxFacts)
          .set({ paymentEventId: event.id, updatedAt: new Date() })
          .where(eq(accountingEmployerTaxFacts.id, fact.id));
      }

      const posted = event ? await postEmployerTaxEventIn(tx, event) : { journal: null, reason: "Evento de pago no encontrado." };
      return { factId: fact.id, ...posted };
    });
  } catch (error) {
    if (isApiError(error)) throw error;
    if (error instanceof ZodError) throw ApiError.badRequest(error.issues[0]?.message ?? "Revisa los datos del pago patronal.");
    throw ApiError.internal("No se pudo registrar el pago de carga patronal.");
  }
}

export async function listEmployerTaxFacts(
  ctx: EmployerTaxContext,
  options: { year?: number; month?: number; branchId?: string | null } = {},
) {
  return withCompanyContext({ companyId: ctx.companyId, actorId: ctx.actorId }, async tx => {
    await authorizeActor(tx, ctx, "read");
    const rows = await tx
      .select({
        id: accountingEmployerTaxFacts.id,
        branchId: accountingEmployerTaxFacts.branchId,
        branchName: branches.name,
        imssRegistroPatronal: accountingEmployerTaxFacts.imssRegistroPatronal,
        year: accountingEmployerTaxFacts.year,
        month: accountingEmployerTaxFacts.month,
        accountingDate: accountingEmployerTaxFacts.accountingDate,
        sourceDocumentRef: accountingEmployerTaxFacts.sourceDocumentRef,
        imssEmployerCents: accountingEmployerTaxFacts.imssEmployerCents,
        rcvCents: accountingEmployerTaxFacts.rcvCents,
        infonavitEmployerCents: accountingEmployerTaxFacts.infonavitEmployerCents,
        isnCents: accountingEmployerTaxFacts.isnCents,
        totalCents: accountingEmployerTaxFacts.totalCents,
        status: accountingEmployerTaxFacts.status,
        provisionJournalId: accountingEmployerTaxFacts.provisionJournalId,
        paymentJournalId: accountingEmployerTaxFacts.paymentJournalId,
        paidAt: accountingEmployerTaxFacts.paidAt,
        paymentReference: accountingEmployerTaxFacts.paymentReference,
      })
      .from(accountingEmployerTaxFacts)
      .innerJoin(branches, eq(branches.id, accountingEmployerTaxFacts.branchId))
      .where(
        and(
          eq(accountingEmployerTaxFacts.companyId, ctx.companyId),
          options.year ? eq(accountingEmployerTaxFacts.year, options.year) : undefined,
          options.month ? eq(accountingEmployerTaxFacts.month, options.month) : undefined,
          options.branchId ? eq(accountingEmployerTaxFacts.branchId, options.branchId) : undefined,
        ),
      )
      .orderBy(desc(accountingEmployerTaxFacts.year), desc(accountingEmployerTaxFacts.month), desc(accountingEmployerTaxFacts.createdAt))
      .limit(200);
    return rows;
  });
}
