import "dotenv/config";
import { db } from "@/lib/db";
import {
  companyBankAccounts, bankTransactions, gatewayTransactions, branchTerminals,
  dailySalesCuts, payrollRuns, payrollPayslips, cfdiNominaTimbrados,
  paymentRunItems, paymentRuns, paymentRequests, employeeProfiles, users, aggregatorSettlements,
  accountingAccounts, accountingCompanySettings, accountingJournals,
  accountingOpenings, accountingRules, costCenters, financialPeriods, operatingExpenses,
  invoices, serviceOrders,
} from "@/lib/db/schema";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { DekService } from "@/lib/security/dek";
import { encryptColumnWithDek } from "@/lib/security/column-cipher";
import { createHmac } from "node:crypto";
import { ensureRecurringPayables } from "@/lib/services/recurring-payable-service";
import { buildFingerprint } from "@/lib/services/bank-statement-service";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { createAccount, linkGateway, linkSource } from "@/lib/services/accounting/account-service";
import { createRule } from "@/lib/services/accounting/mapping-service";
import { createOpening } from "@/lib/services/accounting/opening-service";
import { recognizeExpense } from "@/lib/services/accounting/expense-adapter";
import { insertJournalLines, postInTransaction } from "@/lib/services/accounting/journal-service";
import {
  approvePaymentRequest,
  createOrGetPaymentRequest,
  recordPaymentRequestExecution,
} from "@/lib/services/payment-request-service";
import { COMPANY_ID, DEMO_BRANCHES, USER_ADMIN, USER_SUPER_ADMIN } from "./seed-constants";

// Comisiones demo: mismas tarifas que seed-15 sembró en channelCommissionRates
// (canal tpv: 250 bps de comisión, 1600 bps de IVA). Una sola fuente de verdad
// evita desalinear el ejemplo con la conciliación de commissions.
const TPV_RATE_BPS = 250;
const TPV_VAT_BPS = 1600;

function isoDaysAgo(daysAgo: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function isoDatePlus(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Índice demo (1-based) de la sucursal para descripciones legibles. */
function branchIndex(branchId: string): number {
  const i = DEMO_BRANCHES.findIndex((b) => b.id === branchId);
  return i >= 0 ? i + 1 : 0;
}

interface StatementRow {
  valueDate: string;
  description: string;
  reference: string;
  amountCents: number;
  matchedPaymentRunItemId?: string | null;
}

const DEMO_ACCOUNTS: {
  code: string;
  name: string;
  kind: "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE";
  normalBalance: "DEBIT" | "CREDIT";
}[] = [
  { code: "DEMO-1101", name: "Caja general demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1102", name: "Bancos BBVA operativo demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1103", name: "Terminales por cobrar demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1104", name: "Plataformas por cobrar demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1105", name: "Otros cobros por liquidar demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1106", name: "Fondos fijos de caja chica demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1150", name: "Inventario de insumos demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-1190", name: "IVA acreditable demo", kind: "ASSET", normalBalance: "DEBIT" },
  { code: "DEMO-2101", name: "Proveedores y gastos por pagar demo", kind: "LIABILITY", normalBalance: "CREDIT" },
  { code: "DEMO-2102", name: "Facturas por recibir demo", kind: "LIABILITY", normalBalance: "CREDIT" },
  { code: "DEMO-2103", name: "Nómina por pagar demo", kind: "LIABILITY", normalBalance: "CREDIT" },
  { code: "DEMO-2104", name: "Retenciones y deducciones de nómina demo", kind: "LIABILITY", normalBalance: "CREDIT" },
  { code: "DEMO-2105", name: "Propinas por pagar demo", kind: "LIABILITY", normalBalance: "CREDIT" },
  { code: "DEMO-2190", name: "IVA trasladado por pagar demo", kind: "LIABILITY", normalBalance: "CREDIT" },
  { code: "DEMO-3101", name: "Capital y saldos iniciales demo", kind: "EQUITY", normalBalance: "CREDIT" },
  { code: "DEMO-4101", name: "Ventas de alimentos y bebidas demo", kind: "INCOME", normalBalance: "CREDIT" },
  { code: "DEMO-4102", name: "Ajustes positivos de inventario demo", kind: "INCOME", normalBalance: "CREDIT" },
  { code: "DEMO-5010-ALM", name: "Alimentos y materia prima demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5020-BEB", name: "Bebidas y licores demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5030-MANT", name: "Mantenimiento y equipamiento demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5040-LIMP", name: "Limpieza y químicos demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5050-SERV", name: "Servicios generales y operativos demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5101", name: "Gastos operativos sin partida demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5102", name: "Comisiones de terminales y plataformas demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5103", name: "Sueldos, salarios y aguinaldo demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5201", name: "Costo de ventas por consumo demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5202", name: "Mermas de inventario demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5203", name: "Ajustes negativos de inventario demo", kind: "EXPENSE", normalBalance: "DEBIT" },
  { code: "DEMO-5204", name: "Variaciones de precio en compras demo", kind: "EXPENSE", normalBalance: "DEBIT" },
];

export async function main() {
  console.log("=== Phase 18: Banca corporativa, estado de cuenta, TPV, preparación fiscal y contabilidad ===");

  // --------------------------------------------------------------------
  // 1. Catálogo de cuentas propias (el lado pagador). Número cifrado con
  //    el DEK del tenant, mismo patrón que payee_bank_accounts en seed-15.
  // --------------------------------------------------------------------
  let [account] = await db.select().from(companyBankAccounts)
    .where(and(eq(companyBankAccounts.companyId, COMPANY_ID), eq(companyBankAccounts.active, true)))
    .limit(1);
  if (!account) {
    const dek = await DekService.getDek(COMPANY_ID);
    const accountNumber = "00034281917";
    await db.insert(companyBankAccounts).values({
      companyId: COMPANY_ID,
      label: "BBVA · Cuenta operativa demo",
      accountNumber: encryptColumnWithDek(accountNumber, dek),
      accountLastFour: accountNumber.slice(-4),
      accountFingerprint: createHmac("sha256", dek).update(accountNumber).digest("hex"),
      bankCode: "012", bankName: "BBVA México",
      purpose: "MIXTO",
      openingBalanceCents: 15000000,
      openingAsOfDate: "2026-01-01",
      active: true, registeredBy: USER_ADMIN,
      notes: "Cuenta sintética de demostración: no requiere verificación bancaria real.",
    });
    [account] = await db.select().from(companyBankAccounts)
      .where(and(eq(companyBankAccounts.companyId, COMPANY_ID), eq(companyBankAccounts.active, true)))
      .limit(1);
    console.log("Cuenta corporativa demo creada (BBVA).");
  }
  const sourceBankAccountId = account.id;

  // --------------------------------------------------------------------
  // 2. Estado de cuenta bancario. Salidas espejo de partidas de corrida
  //    reales (suggestMatches las cruza en cuanto la partida esté
  //    CONFIRMED) + depósitos de ventas + comisiones bancarias.
  //    Idempotencia por fingerprint, igual que el import real.
  // --------------------------------------------------------------------
  const [statementExists] = await db.select({ id: bankTransactions.id })
    .from(bankTransactions)
    .where(eq(bankTransactions.companyId, COMPANY_ID))
    .limit(1);

  if (!statementExists) {
    const statement: StatementRow[] = [];

    const items = await db.select({
      id: paymentRunItems.id,
      amountCents: paymentRunItems.amountCents,
      status: paymentRunItems.settlementStatus,
      settlementReference: paymentRunItems.settlementReference,
      settledAt: paymentRunItems.settledAt,
    }).from(paymentRunItems)
      .innerJoin(paymentRuns, eq(paymentRuns.id, paymentRunItems.paymentRunId))
      .where(eq(paymentRuns.companyId, COMPANY_ID))
      .orderBy(desc(paymentRunItems.amountCents))
      .limit(5);
    items.forEach((item, index) => {
      const isConfirmed = item.status === "CONFIRMED";
      statement.push({
        valueDate: isConfirmed && item.settledAt
          ? item.settledAt.toISOString().slice(0, 10)
          : isoDaysAgo(1 + index * 2),
        description: `SPEI DISPERSION CORRIDA ${item.status}`,
        reference: item.settlementReference ?? `SP-9${index + 1}`,
        amountCents: -item.amountCents,
        matchedPaymentRunItemId: isConfirmed ? item.id : null,
      });
    });

    statement.push({
      valueDate: isoDaysAgo(2), description: "COMISION ADMINISTRACION MENSUAL",
      reference: "CB-0001", amountCents: -39900,
    });
    statement.push({
      valueDate: isoDaysAgo(3), description: "IVA COMISIONES BANCARIAS",
      reference: "CB-0002", amountCents: -6384,
    });

    const cuts = await db.select({
      branchId: dailySalesCuts.branchId, businessDate: dailySalesCuts.businessDate,
      tpvDepositCents: dailySalesCuts.tpvDepositCents, depositedCents: dailySalesCuts.depositedCents,
    }).from(dailySalesCuts)
      .where(and(eq(dailySalesCuts.companyId, COMPANY_ID), eq(dailySalesCuts.shift, "COMPLETO")))
      .orderBy(desc(dailySalesCuts.businessDate))
      .limit(6);
    for (const cut of cuts) {
      const deposit = cut.tpvDepositCents ?? cut.depositedCents;
      if (!deposit) continue;
      statement.push({
        valueDate: String(cut.businessDate),
        description: `DEPOSITO VENTAS SUCURSAL ${branchIndex(cut.branchId)}`,
        reference: `DEP-${String(cut.businessDate).replaceAll("-", "")}`,
        amountCents: deposit,
      });
    }

    const settlements = await db.select()
      .from(aggregatorSettlements)
      .where(eq(aggregatorSettlements.companyId, COMPANY_ID))
      .orderBy(desc(aggregatorSettlements.periodEnd))
      .limit(2);
    for (const [index, settlement] of settlements.entries()) {
      if (!settlement.netDepositedCents) continue;
      statement.push({
        valueDate: isoDatePlus(String(settlement.periodEnd), 1 + index),
        description: `LIQUIDACION ${settlement.channel}`,
        reference: `AGG-${index + 1}`,
        amountCents: settlement.netDepositedCents,
      });
    }

    if (statement.length) {
      const matchedAt = new Date();
      await db.insert(bankTransactions).values(statement.map((row) => ({
        companyId: COMPANY_ID,
        sourceBankAccountId,
        valueDate: row.valueDate,
        description: row.description,
        reference: row.reference,
        amountCents: row.amountCents,
        fingerprint: buildFingerprint({
          sourceBankAccountId, valueDate: row.valueDate,
          reference: row.reference, amountCents: row.amountCents,
        }),
        matchStatus: row.matchedPaymentRunItemId ? ("MATCHED" as const) : ("UNMATCHED" as const),
        matchedPaymentRunItemId: row.matchedPaymentRunItemId ?? null,
        matchedAt: row.matchedPaymentRunItemId ? matchedAt : null,
        matchedBy: row.matchedPaymentRunItemId ? USER_SUPER_ADMIN : null,
        matchNotes: row.matchedPaymentRunItemId ? "Conciliación demo contra comprobante SPEI confirmado." : null,
        importedBy: USER_ADMIN,
      })));
    }
    console.log(`Estado de cuenta demo importado: ${statement.length} movimientos.`);
  }

  // --------------------------------------------------------------------
  // 3. Transacciones de gateway (conciliación TPV). Deriva cortes con
  //    ventas de tarjeta: mismo monto, tarifa del canal tpv.
  // --------------------------------------------------------------------
  const [gatewayExists] = await db.select({ id: gatewayTransactions.id })
    .from(gatewayTransactions)
    .where(eq(gatewayTransactions.companyId, COMPANY_ID))
    .limit(1);

  if (!gatewayExists) {
    const cuts = await db.select({
      branchId: dailySalesCuts.branchId, businessDate: dailySalesCuts.businessDate,
      cardSales: dailySalesCuts.cardSales,
    }).from(dailySalesCuts)
      .where(and(
        eq(dailySalesCuts.companyId, COMPANY_ID),
        eq(dailySalesCuts.shift, "COMPLETO"),
        sql`${dailySalesCuts.cardSales} > 0`,
      ))
      .orderBy(desc(dailySalesCuts.businessDate))
      .limit(7);

    const terminals = await db.select().from(branchTerminals)
      .where(eq(branchTerminals.companyId, COMPANY_ID));

    const rows: (typeof gatewayTransactions.$inferInsert)[] = [];
    for (const cut of cuts) {
      const terminal = terminals.find((t) => t.branchId === cut.branchId);
      if (!terminal) continue;
      // Dos cobros por corte: 60/40 de la venta con tarjeta.
      [0.6, 0.4].forEach((share, index) => {
        const firstGross = Math.round(cut.cardSales! * 0.6);
        const gross = index === 0 ? firstGross : cut.cardSales! - firstGross;
        if (gross <= 0) return;
        const fee = Math.round(gross * TPV_RATE_BPS / 10_000);
        const feeVat = Math.round(fee * TPV_VAT_BPS / 10_000);
        rows.push({
          companyId: COMPANY_ID, branchId: cut.branchId, acquirer: terminal.acquirer,
          externalId: `GW-DEMO-${terminal.serialNumber}-${cut.businessDate}-${index + 1}`,
          authorizationCode: `A${(gross % 900000) + 100000}`,
          transactionDate: new Date(`${cut.businessDate}T20:${index === 0 ? "05" : "35"}:00Z`),
          cardLast4: index === 0 ? "4242" : "5310",
          cardBrand: index === 0 ? "VISA" : "MASTERCARD",
          cardType: index === 0 ? "CREDIT" : "DEBIT",
          grossAmountCents: gross, feeAmountCents: fee, feeVatCents: feeVat,
          netAmountCents: gross - fee - feeVat,
          destinationBankAccountId: sourceBankAccountId,
          settlementDate: isoDatePlus(String(cut.businessDate), 1),
          batchNumber: `L-${String(cut.businessDate).replaceAll("-", "")}-${index + 1}`,
          status: "SETTLED", importedBy: USER_ADMIN,
        });
      });
    }
    if (rows.length) {
      await db.insert(gatewayTransactions).values(rows).onConflictDoNothing({
        target: [gatewayTransactions.companyId, gatewayTransactions.acquirer, gatewayTransactions.externalId],
      });
    }
    console.log(`Transacciones de gateway demo: ${rows.length}.`);
  }

  // Cruzar al menos 2 depósitos bancarios demo contra pasarela si aún no hay
  // ninguno conciliado, para que el saldo conciliado refleje ingresos reales y
  // queden otros movimientos UNMATCHED para demostrar la bandeja de conciliación.
  const [matchedDepositExists] = await db
    .select({ id: bankTransactions.id })
    .from(bankTransactions)
    .where(and(
      eq(bankTransactions.companyId, COMPANY_ID),
      eq(bankTransactions.matchStatus, "MATCHED"),
      sql`${bankTransactions.matchedGatewayTransactionId} IS NOT NULL`,
    ))
    .limit(1);
  if (!matchedDepositExists) {
    const sampleGateways = await db
      .select({
        id: gatewayTransactions.id,
        netAmountCents: gatewayTransactions.netAmountCents,
        settlementDate: gatewayTransactions.settlementDate,
        externalId: gatewayTransactions.externalId,
      })
      .from(gatewayTransactions)
      .where(and(eq(gatewayTransactions.companyId, COMPANY_ID), eq(gatewayTransactions.status, "SETTLED")))
      .orderBy(desc(gatewayTransactions.transactionDate))
      .limit(2);

    const matchedNow = new Date();
    for (const [idx, gw] of sampleGateways.entries()) {
      const valueDate = String(gw.settlementDate ?? isoDaysAgo(idx + 1)).slice(0, 10);
      const ref = `DEP-GW-${idx + 1}-${valueDate.replaceAll("-", "")}`;
      await db.insert(bankTransactions).values({
        companyId: COMPANY_ID,
        sourceBankAccountId,
        valueDate,
        description: `LIQUIDACION TERMINAL TPV ${gw.externalId ?? ""}`.trim(),
        reference: ref,
        amountCents: gw.netAmountCents,
        fingerprint: buildFingerprint({
          companyId: COMPANY_ID,
          sourceBankAccountId,
          valueDate,
          reference: ref,
          amountCents: gw.netAmountCents,
        }),
        matchStatus: "MATCHED",
        matchedGatewayTransactionId: gw.id,
        matchedAt: matchedNow,
        matchedBy: USER_SUPER_ADMIN,
        matchNotes: "Conciliación demo de depósito TPV confirmado en estado de cuenta.",
        importedBy: USER_ADMIN,
      }).onConflictDoNothing({ target: bankTransactions.fingerprint });
    }
  }

  // --------------------------------------------------------------------
  // 4. Payables recurrentes: DERIVADOS de los contratos activos vía el
  //    servicio real (idempotente, ventana ±60 días). No se inventan.
  // --------------------------------------------------------------------
  const payables = await ensureRecurringPayables({ companyId: COMPANY_ID });
  console.log(`Payables recurrentes OPEN: +${payables.created} nuevas sobre ${payables.contractsConsidered} contratos considerados.`);

  // --------------------------------------------------------------------
  // 4b. Solicitudes de Pago Trazables (FIN-04) con folios consecutivos SP,
  //     vinculadas a UUIDs reales de Gasto, Factura y Orden de Servicio.
  //     Idempotentes por (companyId, obligationType, obligationId).
  // --------------------------------------------------------------------
  const [mantExpense] = await db
    .select()
    .from(operatingExpenses)
    .where(and(eq(operatingExpenses.companyId, COMPANY_ID), eq(operatingExpenses.category, "MANTENIMIENTO")))
    .limit(1);
  const [invForRequest] = await db
    .select()
    .from(invoices)
    .where(and(eq(invoices.companyId, COMPANY_ID), eq(invoices.folio, "7701")))
    .limit(1);
  const [osForRequest] = await db
    .select()
    .from(serviceOrders)
    .where(and(eq(serviceOrders.companyId, COMPANY_ID), eq(serviceOrders.folio, "OS-POL-2026-0001")))
    .limit(1);

  // Limpiar solicitudes demo previas con obligationId sintético si existieran.
  await db
    .delete(paymentRequests)
    .where(
      and(
        eq(paymentRequests.companyId, COMPANY_ID),
        inArray(paymentRequests.obligationId, ["DEMO-OBL-MANT-001", "FAC-9842", "OS-CORP-2026-DEMO1"]),
      ),
    );

  const reqPending = await createOrGetPaymentRequest({
    companyId: COMPANY_ID,
    branchId: mantExpense?.branchId ?? DEMO_BRANCHES[0].id,
    obligationType: "EXPENSE",
    obligationId: mantExpense?.id ?? "DEMO-OBL-MANT-001",
    description: mantExpense?.description ?? "Mantenimiento preventivo de extractores cocina Condesa",
    totalAmountCents: mantExpense?.amount ?? 348000,
    requestedBy: USER_ADMIN,
  });
  const reqApproved = await createOrGetPaymentRequest({
    companyId: COMPANY_ID,
    branchId: invForRequest?.branchId ?? DEMO_BRANCHES[1].id,
    obligationType: "INVOICE",
    obligationId: invForRequest?.id ?? "FAC-9842",
    description: invForRequest
      ? `Factura ${invForRequest.serie ? `${invForRequest.serie}-` : ""}${invForRequest.folio ?? invForRequest.id.slice(0, 8)} · ${invForRequest.nombreEmisor ?? "Proveedor"}`
      : "Factura proveedor conciliada 3-Way Match (Polanco)",
    totalAmountCents: invForRequest?.total ?? 487200,
    requestedBy: USER_ADMIN,
  });
  if (reqApproved.request.approvalStatus === "PENDING") {
    await approvePaymentRequest({
      companyId: COMPANY_ID,
      requestId: reqApproved.request.id,
      approvedBy: USER_SUPER_ADMIN,
      reason: "Aprobada para programación en corrida SPEI.",
    });
  }
  const osTotalCents = osForRequest?.amount && osForRequest.amount > 0 ? osForRequest.amount : 1200000;
  const reqPartial = await createOrGetPaymentRequest({
    companyId: COMPANY_ID,
    branchId: osForRequest?.branchId ?? null,
    obligationType: "SERVICE_ORDER",
    obligationId: osForRequest?.id ?? "OS-CORP-2026-DEMO1",
    description: osForRequest
      ? `Anticipo 50% ${osForRequest.folio} · ${(osForRequest.scope ?? "Orden de servicio").slice(0, 80)}`
      : "Anticipo 50% renovación de póliza de fumigación corporativa",
    totalAmountCents: osTotalCents,
    requestedBy: USER_ADMIN,
  });
  if (reqPartial.request.approvalStatus === "PENDING") {
    await approvePaymentRequest({
      companyId: COMPANY_ID,
      requestId: reqPartial.request.id,
      approvedBy: USER_SUPER_ADMIN,
      reason: "Autorizado anticipo parcial del 50%.",
    });
  }
  if (reqPartial.request.paidAmountCents === 0) {
    await recordPaymentRequestExecution({
      companyId: COMPANY_ID,
      requestId: reqPartial.request.id,
      amountCents: Math.round(osTotalCents / 2),
    });
  }
  console.log(
    `Solicitudes de pago trazables demo: ${reqPending.request.folio}, ${reqApproved.request.folio}, ${reqPartial.request.folio}.`,
  );

  // --------------------------------------------------------------------
  // 5. Preparación fiscal de la nómina ordinaria: sin PAC, UUID ni timbrado.
  //    Conserva el mismo período que usa executePayrollRun.
  // --------------------------------------------------------------------
  const [run] = await db.select().from(payrollRuns)
    .where(and(eq(payrollRuns.companyId, COMPANY_ID), isNull(payrollRuns.aguinaldoFiscalYear)))
    .orderBy(desc(payrollRuns.createdAt))
    .limit(1);
  if (!run) {
    console.log("Sin corridas de nómina: corre la fase 15 antes de la demo de CFDI.");
    return;
  }
  const payslips = await db.select({
    userId: payrollPayslips.userId,
    totalPercepcionesCents: payrollPayslips.totalPercepcionesCents,
    totalDeduccionesCents: payrollPayslips.totalDeduccionesCents,
    rfc: employeeProfiles.rfc,
    nombre: users.name,
  }).from(payrollPayslips)
    .leftJoin(employeeProfiles, eq(employeeProfiles.userId, payrollPayslips.userId))
    .leftJoin(users, eq(users.id, payrollPayslips.userId))
    .where(eq(payrollPayslips.runId, run.id));

  const periodo = `${run.periodStart} - ${run.periodEnd}`;
  let preparados = 0;
  for (const [index, payslip] of payslips.entries()) {
    if (!payslip.rfc) continue;
    await db.insert(cfdiNominaTimbrados).values({
      companyId: COMPANY_ID, empleadoRfc: payslip.rfc,
      empleadoNombre: payslip.nombre ?? `Empleado demo ${index + 1}`,
      periodo,
      status: "PENDIENTE",
      totalPercepcionesCents: payslip.totalPercepcionesCents,
      totalDeduccionesCents: payslip.totalDeduccionesCents,
      rawResponse: { source: "DEMO_SEED", note: "Preparación de demostración; no se envió al PAC ni acredita timbrado." },
    }).onConflictDoUpdate({
      target: [cfdiNominaTimbrados.companyId, cfdiNominaTimbrados.empleadoRfc, cfdiNominaTimbrados.periodo],
      set: {
        totalPercepcionesCents: payslip.totalPercepcionesCents,
        totalDeduccionesCents: payslip.totalDeduccionesCents,
      },
    });
    preparados++;
  }
  console.log(`Preparaciones fiscales demo: ${preparados} PENDIENTE, sin timbrar (período ${periodo}).`);

  // --------------------------------------------------------------------
  // 6. Contabilidad integrada demo (Catálogo, vínculos, reglas, apertura
  //    y reconocimiento de gastos aprobados).
  // --------------------------------------------------------------------
  const acctCtx = { companyId: COMPANY_ID, actorId: USER_SUPER_ADMIN, role: "SUPER_ADMIN" as const };
  const existingAccounts = await withCompanyContext(
    { companyId: COMPANY_ID, actorId: USER_SUPER_ADMIN },
    (tx) => tx.select().from(accountingAccounts).where(eq(accountingAccounts.companyId, COMPANY_ID)),
  );
  const accountByCode = new Map<string, string>(existingAccounts.map((a) => [a.code, a.id]));

  for (const acc of DEMO_ACCOUNTS) {
    if (!accountByCode.has(acc.code)) {
      const created = await createAccount(acctCtx, {
        ...acc,
        postable: true,
        active: true,
        validFrom: "2026-01-01",
      });
      accountByCode.set(acc.code, created.id);
    }
  }

  const allCCs = await db.select().from(costCenters).where(eq(costCenters.companyId, COMPANY_ID));
  const ccToAccountCode: Record<string, string> = {
    "CC-ALM": "DEMO-5010-ALM",
    "CC-BEB": "DEMO-5020-BEB",
    "CC-MANT": "DEMO-5030-MANT",
    "CC-LIMP": "DEMO-5040-LIMP",
    "CC-SERV": "DEMO-5050-SERV",
  };
  for (const cc of allCCs) {
    const targetCode = ccToAccountCode[cc.code];
    const targetAccId = targetCode ? accountByCode.get(targetCode) : undefined;
    if (targetAccId) {
      await linkSource(acctCtx, { accountId: targetAccId, costCenterId: cc.id });
    }
  }
  await linkSource(acctCtx, {
    accountId: accountByCode.get("DEMO-1102")!,
    bankAccountId: sourceBankAccountId,
  });

  for (const acquirer of ["CLIP", "BBVA", "SANTANDER", "MERCADO_PAGO"] as const) {
    await linkGateway(acctCtx, {
      accountId: accountByCode.get("DEMO-1103")!,
      gatewayAcquirer: acquirer,
      salesDestination: "CARD",
    });
  }

  const existingRules = await withCompanyContext(
    { companyId: COMPANY_ID, actorId: USER_SUPER_ADMIN },
    (tx) =>
      tx
        .select({
          id: accountingRules.id,
          code: accountingRules.code,
          name: accountingRules.name,
          eventType: accountingRules.eventType,
          version: accountingRules.version,
          effectiveFrom: accountingRules.effectiveFrom,
          active: accountingRules.active,
        })
        .from(accountingRules)
        .where(eq(accountingRules.companyId, COMPANY_ID))
        .orderBy(desc(accountingRules.version)),
  );
  const latestRuleByCode = new Map<string, (typeof existingRules)[number]>();
  for (const r of existingRules) {
    if (!latestRuleByCode.has(r.code)) latestRuleByCode.set(r.code, r);
  }
  const existingRuleCodes = new Set(latestRuleByCode.keys());

  // Retirar (por versión inmutable active=false) reglas legadas con eventType/roles obsoletos
  const LEGACY_RULE_CODES = [
    "DEMO_DAILY_SALES_CUT",
    "DEMO_PETTY_CASH_EXPENSE",
    "DEMO_GATEWAY_SETTLEMENT",
    "DEMO_PAYROLL_APPROVED",
    "DEMO_RECEIVING_ACCRUED",
    "DEMO_SUPPLIER_INVOICE_MATCHED",
  ];
  for (const legacyCode of LEGACY_RULE_CODES) {
    const latest = latestRuleByCode.get(legacyCode);
    if (latest && latest.active) {
      await createRule(acctCtx, {
        code: latest.code,
        name: latest.name,
        eventType: latest.eventType,
        effectiveFrom: isoDatePlus(latest.effectiveFrom, 1),
        supersedesId: latest.id,
        active: false,
        notes: "Regla demo legada retirada automáticamente en favor de la versión vigente.",
        entries: [
          {
            role: "LEGACY_RETIRED",
            accountId: accountByCode.get("DEMO-5101")!,
            required: false,
          },
        ],
      });
    }
  }

  const DEMO_RULES: {
    code: string;
    name: string;
    eventType: string;
    entries: { role: string; accountCode: string; required?: boolean }[];
  }[] = [
    {
      code: "DEMO_EXPENSE_RECOGNIZED",
      name: "Reconocimiento de gasto operativo demo",
      eventType: "EXPENSE_RECOGNIZED",
      entries: [
        { role: "EXPENSE", accountCode: "DEMO-5101", required: true },
        { role: "PAYABLE", accountCode: "DEMO-2101", required: true },
        { role: "RECOVERABLE_TAX", accountCode: "DEMO-1190", required: true },
      ],
    },
    {
      code: "DEMO_EXPENSE_PAYMENT",
      name: "Pago de gasto operativo demo",
      eventType: "EXPENSE_PAYMENT",
      entries: [
        { role: "PAYABLE", accountCode: "DEMO-2101", required: true },
        { role: "PAYMENT_SOURCE", accountCode: "DEMO-1102", required: true },
      ],
    },
    {
      code: "DEMO_SALE_RECOGNIZED_V2",
      name: "Reconocimiento de corte diario de ventas demo",
      eventType: "SALE_RECOGNIZED",
      entries: [
        { role: "CASH", accountCode: "DEMO-1101", required: false },
        { role: "CARD_RECEIVABLE", accountCode: "DEMO-1103", required: false },
        { role: "PLATFORM_RECEIVABLE", accountCode: "DEMO-1104", required: false },
        { role: "OTHER_RECEIVABLE", accountCode: "DEMO-1105", required: false },
        { role: "SALES_REVENUE", accountCode: "DEMO-4101", required: true },
        { role: "SALES_TAX", accountCode: "DEMO-2190", required: false },
        { role: "TIPS_PAYABLE", accountCode: "DEMO-2105", required: false },
      ],
    },
    {
      code: "DEMO_SETTLEMENT_RECOGNIZED",
      name: "Liquidación de terminal y plataforma demo",
      eventType: "SETTLEMENT_RECOGNIZED",
      entries: [
        { role: "RECEPTION_SOURCE", accountCode: "DEMO-1102", required: true },
        { role: "COMMISSION_EXPENSE", accountCode: "DEMO-5102", required: false },
        { role: "RECOVERABLE_TAX", accountCode: "DEMO-1190", required: false },
      ],
    },
    {
      code: "DEMO_PURCHASE_RECEIVED",
      name: "Recepción de mercancía por facturar demo",
      eventType: "PURCHASE_RECEIVED",
      entries: [
        { role: "INVENTORY", accountCode: "DEMO-1150", required: true },
        { role: "RECEIVING_PENDING", accountCode: "DEMO-2102", required: true },
      ],
    },
    {
      code: "DEMO_PURCHASE_INVOICED",
      name: "Factura de proveedor conciliada contra recepción demo",
      eventType: "PURCHASE_INVOICED",
      entries: [
        { role: "RECEIVING_PENDING", accountCode: "DEMO-2102", required: true },
        { role: "PURCHASE_VARIANCE", accountCode: "DEMO-5204", required: false },
        { role: "RECOVERABLE_TAX", accountCode: "DEMO-1190", required: false },
        { role: "PAYABLE", accountCode: "DEMO-2101", required: true },
      ],
    },
    {
      code: "DEMO_INVOICE_PAID",
      name: "Pago de factura de proveedor demo",
      eventType: "INVOICE_PAID",
      entries: [
        { role: "PAYABLE", accountCode: "DEMO-2101", required: true },
        { role: "PAYMENT_SOURCE", accountCode: "DEMO-1102", required: true },
      ],
    },
    {
      code: "DEMO_PETTY_CASH_EXPENSE_V2",
      name: "Salida de caja chica demo",
      eventType: "PETTY_CASH_EXPENSE",
      entries: [
        { role: "EXPENSE", accountCode: "DEMO-5101", required: true },
        { role: "PETTY_CASH", accountCode: "DEMO-1106", required: true },
        { role: "RECOVERABLE_TAX", accountCode: "DEMO-1190", required: false },
      ],
    },
    {
      code: "DEMO_PETTY_CASH_REPLENISHED",
      name: "Reposición de fondo fijo de caja chica demo",
      eventType: "PETTY_CASH_REPLENISHED",
      entries: [
        { role: "PETTY_CASH", accountCode: "DEMO-1106", required: true },
        { role: "PAYMENT_SOURCE", accountCode: "DEMO-1102", required: true },
      ],
    },
    {
      code: "DEMO_PAYROLL_RECOGNIZED",
      name: "Devengo de nómina aprobada demo",
      eventType: "PAYROLL_RECOGNIZED",
      entries: [
        { role: "PAYROLL_EXPENSE", accountCode: "DEMO-5103", required: true },
        { role: "TIPS_PAYABLE", accountCode: "DEMO-2105", required: false },
        { role: "PAYROLL_PAYABLE", accountCode: "DEMO-2103", required: true },
        { role: "PAYROLL_DEDUCTIONS", accountCode: "DEMO-2104", required: false },
      ],
    },
    {
      code: "DEMO_PAYROLL_PAID",
      name: "Dispersión de nómina demo",
      eventType: "PAYROLL_PAID",
      entries: [
        { role: "PAYROLL_PAYABLE", accountCode: "DEMO-2103", required: true },
        { role: "PAYMENT_SOURCE", accountCode: "DEMO-1102", required: true },
      ],
    },
    {
      code: "DEMO_INVENTORY_USED",
      name: "Consumo de inventario (costo de ventas) demo",
      eventType: "INVENTORY_USED",
      entries: [
        { role: "COGS", accountCode: "DEMO-5201", required: true },
        { role: "INVENTORY", accountCode: "DEMO-1150", required: true },
      ],
    },
    {
      code: "DEMO_INVENTORY_WASTED",
      name: "Merma de inventario demo",
      eventType: "INVENTORY_WASTED",
      entries: [
        { role: "WASTE", accountCode: "DEMO-5202", required: true },
        { role: "INVENTORY", accountCode: "DEMO-1150", required: true },
      ],
    },
    {
      code: "DEMO_SERVICE_ORDER_RECOGNIZED",
      name: "Reconocimiento de orden de servicio cerrada demo",
      eventType: "SERVICE_ORDER_RECOGNIZED",
      entries: [
        { role: "EXPENSE", accountCode: "DEMO-5030-MANT", required: true },
        { role: "PAYABLE", accountCode: "DEMO-2101", required: true },
        { role: "RECOVERABLE_TAX", accountCode: "DEMO-1190", required: false },
      ],
    },
    {
      code: "DEMO_SERVICE_ORDER_PAID",
      name: "Pago de orden de servicio demo",
      eventType: "SERVICE_ORDER_PAID",
      entries: [
        { role: "PAYABLE", accountCode: "DEMO-2101", required: true },
        { role: "PAYMENT_SOURCE", accountCode: "DEMO-1102", required: true },
      ],
    },
  ];

  const REPLACEMENT_V2_CODES = new Set(["DEMO_SALE_RECOGNIZED_V2", "DEMO_PETTY_CASH_EXPENSE_V2"]);
  for (const ruleDef of DEMO_RULES) {
    const latest = latestRuleByCode.get(ruleDef.code);
    if (!existingRuleCodes.has(ruleDef.code)) {
      await createRule(acctCtx, {
        code: ruleDef.code,
        name: ruleDef.name,
        eventType: ruleDef.eventType,
        effectiveFrom: REPLACEMENT_V2_CODES.has(ruleDef.code) ? "2026-01-02" : "2026-01-01",
        active: true,
        entries: ruleDef.entries.map((e) => ({
          role: e.role,
          accountId: accountByCode.get(e.accountCode)!,
          required: e.required ?? true,
        })),
      });
    } else if (
      REPLACEMENT_V2_CODES.has(ruleDef.code) &&
      latest &&
      latest.effectiveFrom < "2026-01-02"
    ) {
      await createRule(acctCtx, {
        code: ruleDef.code,
        name: ruleDef.name,
        eventType: ruleDef.eventType,
        effectiveFrom: "2026-01-02",
        supersedesId: latest.id,
        active: true,
        notes: "Alineada a fecha efectiva posterior al retiro de regla legada.",
        entries: ruleDef.entries.map((e) => ({
          role: e.role,
          accountId: accountByCode.get(e.accountCode)!,
          required: e.required ?? true,
        })),
      });
    }
  }

  const existingOpenings = await withCompanyContext(
    { companyId: COMPANY_ID, actorId: USER_SUPER_ADMIN },
    (tx) => tx.select({ id: accountingOpenings.id }).from(accountingOpenings).where(eq(accountingOpenings.companyId, COMPANY_ID)),
  );
  if (existingOpenings.length === 0) {
    await createOpening(acctCtx, {
      openingDate: "2026-01-01",
      memo: "Apertura contable demo para validar contabilidad integrada.",
      reason: "Publicación inicial de saldos de apertura del entorno demo.",
      lines: [
        {
          accountId: accountByCode.get("DEMO-1101")!,
          debitCents: 2500000,
          creditCents: 0,
          memo: "Efectivo inicial en caja general",
        },
        {
          accountId: accountByCode.get("DEMO-1102")!,
          debitCents: 15000000,
          creditCents: 0,
          memo: "Saldo inicial banco operativo BBVA",
        },
        {
          accountId: accountByCode.get("DEMO-1106")!,
          debitCents: 1500000,
          creditCents: 0,
          memo: "Fondos fijos de caja chica 3 sucursales",
        },
        {
          accountId: accountByCode.get("DEMO-1150")!,
          debitCents: 8500000,
          creditCents: 0,
          memo: "Inventario inicial valorizado",
        },
        {
          accountId: accountByCode.get("DEMO-3101")!,
          debitCents: 0,
          creditCents: 27500000,
          memo: "Capital contable y saldos iniciales",
        },
      ],
      documents: [
        {
          label: "Estado de cuenta BBVA apertura",
          reference: "DEMO-OPEN-BBVA-2026-01",
          amountCents: 15000000,
        },
        {
          label: "Arqueo inicial de cajas y fondos fijos",
          reference: "DEMO-OPEN-CASH-2026-01",
          amountCents: 4000000,
        },
        {
          label: "Inventario físico inicial valorizado",
          reference: "DEMO-OPEN-INV-2026-01",
          amountCents: 8500000,
        },
      ],
    });
  }

  const eligibleExpenses = await db.select({ id: operatingExpenses.id })
    .from(operatingExpenses)
    .where(and(
      eq(operatingExpenses.companyId, COMPANY_ID),
      inArray(operatingExpenses.status, ["APPROVED", "PAID"]),
    ));
  for (const exp of eligibleExpenses) {
    await recognizeExpense({ companyId: COMPANY_ID, actorId: USER_SUPER_ADMIN }, exp.id).catch(() => {});
  }

  // Activar modo contable COMPARISON para la empresa demo: expone Balanza,
  // Estado de Resultados Contable, Balance General, Pólizas y Puente P&L→Caja
  // en la navegación de Finanzas sin bloquear flujos operativos.
  await withCompanyContext({ companyId: COMPANY_ID, actorId: USER_SUPER_ADMIN }, async (tx) => {
    const now = new Date();
    await tx
      .insert(accountingCompanySettings)
      .values({
        companyId: COMPANY_ID,
        mode: "COMPARISON",
        postingEnabled: true,
        reviewEnabled: true,
        openingDate: "2026-01-01",
        activatedAt: now,
        activatedBy: USER_SUPER_ADMIN,
        updatedBy: USER_SUPER_ADMIN,
      })
      .onConflictDoUpdate({
        target: accountingCompanySettings.companyId,
        set: {
          mode: "COMPARISON",
          postingEnabled: true,
          reviewEnabled: true,
          openingDate: "2026-01-01",
          updatedBy: USER_SUPER_ADMIN,
          updatedAt: now,
        },
      });

    // Sembrar pólizas publicadas representativas de ventas, cobro TPV y pagos
    // (idempotentes por descripción única) para que el Estado de Resultados
    // Contable, Balance General y Flujo Realizado muestren actividad real.
    const existingJournals = await tx
      .select({ description: accountingJournals.description })
      .from(accountingJournals)
      .where(eq(accountingJournals.companyId, COMPANY_ID));
    const postedDescriptions = new Set(existingJournals.map((j) => j.description));

    const closedPeriodsRows = await tx
      .select({ year: financialPeriods.year, month: financialPeriods.month })
      .from(financialPeriods)
      .where(and(eq(financialPeriods.companyId, COMPANY_ID), eq(financialPeriods.status, "CLOSED")));
    const closedPeriods = new Set(
      closedPeriodsRows.map((p) => `${p.year}-${String(p.month).padStart(2, "0")}`),
    );
    const openFallbackDate = now.toISOString().slice(0, 10);
    const toOpenAccountingDate = (isoDate: string): string =>
      closedPeriods.has(isoDate.slice(0, 7)) ? openFallbackDate : isoDate;

    const recentCuts = await tx
      .select({
        id: dailySalesCuts.id,
        branchId: dailySalesCuts.branchId,
        businessDate: dailySalesCuts.businessDate,
        totalSales: dailySalesCuts.totalSales,
        cashSales: dailySalesCuts.cashSales,
        cardSales: dailySalesCuts.cardSales,
        taxAmount: dailySalesCuts.taxAmount,
      })
      .from(dailySalesCuts)
      .where(and(eq(dailySalesCuts.companyId, COMPANY_ID), eq(dailySalesCuts.shift, "COMPLETO")))
      .orderBy(desc(dailySalesCuts.businessDate))
      .limit(6);

    for (const cut of recentCuts) {
      const total = Number(cut.totalSales || 0);
      if (total <= 0) continue;
      const descText = `Venta diaria demo · ${cut.businessDate} · Sucursal ${branchIndex(cut.branchId)}`;
      if (postedDescriptions.has(descText)) continue;

      const cash = Math.max(0, Number(cut.cashSales ?? Math.round(total * 0.35)));
      const card = Math.max(0, total - cash);
      const tax = cut.taxAmount != null && cut.taxAmount > 0 && cut.taxAmount < total
        ? Number(cut.taxAmount)
        : Math.round(total - total / 1.16);
      const netRevenue = total - tax;

      const lines = [
        ...(cash > 0 ? [{ accountId: accountByCode.get("DEMO-1101")!, costCenterId: null, debitCents: cash, creditCents: 0, memo: "Cobro en efectivo" }] : []),
        ...(card > 0 ? [{ accountId: accountByCode.get("DEMO-1103")!, costCenterId: null, debitCents: card, creditCents: 0, memo: "Cobro en terminal TPV por liquidar" }] : []),
        { accountId: accountByCode.get("DEMO-4101")!, costCenterId: null, debitCents: 0, creditCents: netRevenue, memo: "Ventas netas de alimentos y bebidas" },
        ...(tax > 0 ? [{ accountId: accountByCode.get("DEMO-2190")!, costCenterId: null, debitCents: 0, creditCents: tax, memo: "IVA trasladado 16%" }] : []),
      ];

      const [draft] = await tx
        .insert(accountingJournals)
        .values({
          companyId: COMPANY_ID,
          accountingDate: toOpenAccountingDate(String(cut.businessDate)),
          businessDate: String(cut.businessDate),
          description: descText,
          currency: "MXN",
          branchId: cut.branchId,
          createdBy: USER_SUPER_ADMIN,
          updatedBy: USER_SUPER_ADMIN,
        })
        .returning();
      if (draft) {
        await insertJournalLines(tx, COMPANY_ID, draft.id, lines);
        await postInTransaction(tx, COMPANY_ID, USER_SUPER_ADMIN, draft.id, draft.version, "Publicación de venta diaria demo.");
        postedDescriptions.add(descText);
      }

      // Liquidación bancaria T+1 de la porción de tarjeta (con comisión TPV + IVA)
      const settleDesc = `Liquidación TPV demo · ${cut.businessDate} · Sucursal ${branchIndex(cut.branchId)}`;
      if (card > 0 && !postedDescriptions.has(settleDesc)) {
        const fee = Math.round((card * TPV_RATE_BPS) / 10_000);
        const feeVat = Math.round((fee * TPV_VAT_BPS) / 10_000);
        const netDeposit = card - fee - feeVat;
        if (netDeposit > 0) {
          const settleDate = isoDatePlus(String(cut.businessDate), 1);
          const [sDraft] = await tx
            .insert(accountingJournals)
            .values({
              companyId: COMPANY_ID,
              accountingDate: toOpenAccountingDate(settleDate),
              businessDate: settleDate,
              description: settleDesc,
              currency: "MXN",
              branchId: cut.branchId,
              createdBy: USER_SUPER_ADMIN,
              updatedBy: USER_SUPER_ADMIN,
            })
            .returning();
          if (sDraft) {
            await insertJournalLines(tx, COMPANY_ID, sDraft.id, [
              { accountId: accountByCode.get("DEMO-1102")!, costCenterId: null, debitCents: netDeposit, creditCents: 0, memo: "Depósito neto TPV en BBVA" },
              ...(fee > 0 ? [{ accountId: accountByCode.get("DEMO-5102")!, costCenterId: null, debitCents: fee, creditCents: 0, memo: "Comisión TPV" }] : []),
              ...(feeVat > 0 ? [{ accountId: accountByCode.get("DEMO-1190")!, costCenterId: null, debitCents: feeVat, creditCents: 0, memo: "IVA acreditable comisión TPV" }] : []),
              { accountId: accountByCode.get("DEMO-1103")!, costCenterId: null, debitCents: 0, creditCents: card, memo: "Liquidación terminal por cobrar" },
            ]);
            await postInTransaction(tx, COMPANY_ID, USER_SUPER_ADMIN, sDraft.id, sDraft.version, "Publicación de liquidación TPV demo.");
            postedDescriptions.add(settleDesc);
          }
        }
      }
    }

    // Póliza de pago demo contra proveedores para reflejar salida de banco en Flujo Realizado
    const paidDemoDesc = "Pago SPEI proveedores demo (corrida conciliada)";
    if (!postedDescriptions.has(paidDemoDesc)) {
      const [paidItem] = await tx
        .select({ amountCents: paymentRunItems.amountCents, settledAt: paymentRunItems.settledAt })
        .from(paymentRunItems)
        .innerJoin(paymentRuns, eq(paymentRuns.id, paymentRunItems.paymentRunId))
        .where(and(eq(paymentRuns.companyId, COMPANY_ID), eq(paymentRunItems.settlementStatus, "CONFIRMED")))
        .limit(1);
      if (paidItem && paidItem.amountCents > 0) {
        const payDate = (paidItem.settledAt ?? new Date()).toISOString().slice(0, 10);
        const [pDraft] = await tx
          .insert(accountingJournals)
          .values({
            companyId: COMPANY_ID,
            accountingDate: toOpenAccountingDate(payDate),
            businessDate: payDate,
            description: paidDemoDesc,
            currency: "MXN",
            branchId: DEMO_BRANCHES[0].id,
            createdBy: USER_SUPER_ADMIN,
            updatedBy: USER_SUPER_ADMIN,
          })
          .returning();
        if (pDraft) {
          await insertJournalLines(tx, COMPANY_ID, pDraft.id, [
            { accountId: accountByCode.get("DEMO-2101")!, costCenterId: null, debitCents: paidItem.amountCents, creditCents: 0, memo: "Liquidación pasivo proveedores" },
            { accountId: accountByCode.get("DEMO-1102")!, costCenterId: null, debitCents: 0, creditCents: paidItem.amountCents, memo: "Salida banco BBVA SPEI" },
          ]);
          await postInTransaction(tx, COMPANY_ID, USER_SUPER_ADMIN, pDraft.id, pDraft.version, "Publicación de pago SPEI demo.");
        }
      }
    }
  });

  console.log(`Contabilidad demo configurada en modo COMPARISON: ${accountByCode.size} cuentas, reglas corregidas, apertura y pólizas publicadas.`);

  // Timbrar requiere una acción explícita con seed-fiscalapi-cfdis.
  // Tener credenciales configuradas nunca autoriza efectos externos en el seed demo.
}
