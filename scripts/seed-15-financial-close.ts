import "dotenv/config";
import { db } from "@/lib/db";
import {
  dailySalesCuts, salesCutCashiers, channelCommissionRates, aggregatorSettlements,
  payrollRuns, payrollPayslips, propinas, propinaAsignaciones, financialPeriods,
  paymentRuns, paymentRunItems, operatingExpenses, payees, payeeBankAccounts,
  invoices, supplierBankAccounts, companyBankAccounts,
  tenantOperatingConfig, imssFiles, imssMovements,
} from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { localDateString } from "@/lib/workflows/today";
import { freezePnLPeriod } from "@/lib/services/pnl-snapshot-service";
import { computeClabeCheckDigit, validateClabe } from "@/lib/banking/clabe";
import { DekService } from "@/lib/security/dek";
import { encryptColumnWithDek } from "@/lib/security/column-cipher";
import { createHash, createHmac } from "node:crypto";
import { calculateEmployeePayroll } from "@/lib/services/payroll-service";
import { draftFolio, nextFolio } from "@/lib/services/folio-generator";
import {
  COMPANY_ID, BRANCH_CONDESA, BRANCH_POLANCO, DEMO_BRANCHES,
  USER_ADMIN, USER_SUPER_ADMIN, USER_GERENTE, USER_SUPERVISOR,
  USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3,
} from "./seed-constants";

export async function main() {
  console.log("=== Phase 15: Conciliación, propinas, nómina, IMSS y P&L ===");
  const now = new Date();
  const end = localDateString(new Date(now.getTime() - 86400000), "America/Mexico_City");
  const start = localDateString(new Date(now.getTime() - 7 * 86400000), "America/Mexico_City");

  await db.delete(imssMovements).where(eq(imssMovements.companyId, COMPANY_ID));
  await db.delete(imssFiles).where(eq(imssFiles.companyId, COMPANY_ID));

  await db
    .insert(tenantOperatingConfig)
    .values({
      companyId: COMPANY_ID,
      laborBurdenFactorPercent: "28.00",
      payrollStateTaxPercent: "4.00",
      vatRatePercent: "16.00",
    })
    .onConflictDoUpdate({
      target: tenantOperatingConfig.companyId,
      set: {
        laborBurdenFactorPercent: "28.00",
        payrollStateTaxPercent: "4.00",
        vatRatePercent: "16.00",
        updatedAt: now,
      },
    });

  await db.insert(channelCommissionRates).values([
    { companyId: COMPANY_ID, channel: "tpv", rateBps: 250, vatBps: 1600, effectiveFrom: start },
    { companyId: COMPANY_ID, channel: "rappi", rateBps: 2750, vatBps: 1600, effectiveFrom: start },
    { companyId: COMPANY_ID, branchId: DEMO_BRANCHES[1].id, channel: "rappi", rateBps: 2500, vatBps: 1600, effectiveFrom: start },
  ]);
  const [payroll] = await db.insert(payrollRuns).values({
    companyId: COMPANY_ID, periodStart: start, periodEnd: end, status: "DRAFT",
  }).returning();
  for (const [index, branch] of DEMO_BRANCHES.entries()) {
    const cuts = await db.select().from(dailySalesCuts).where(and(
      eq(dailySalesCuts.companyId, COMPANY_ID), eq(dailySalesCuts.branchId, branch.id),
    ));
    const cut = cuts.find((row) => row.businessDate === end);
    if (!cut) throw new Error("Falta el corte de ayer: ejecuta la fase 12.");
    const shortage = index === 0 ? 25000 : 0;
    const counted = Math.max(0, (cut.cashSales ?? 0) - shortage);
    await db.update(dailySalesCuts).set({
      cashCountedCents: counted, depositedCents: counted,
      status: shortage ? "PENDING_REVIEW" : "VALIDATED",
      validationNotes: shortage ? "Faltante de $250 pendiente de aclaración" : "Arqueo conciliado",
    }).where(eq(dailySalesCuts.id, cut.id));
    await db.insert(salesCutCashiers).values({
      salesCutId: cut.id, cashierName: "Responsable de turno", cashierUserId: branch.operatorId,
      declaredCashCents: counted, expectedCashCents: cut.cashSales, varianceCents: counted - (cut.cashSales ?? 0),
    });
    const poolCents = 18000;
    const [pool] = await db.insert(propinas).values({
      companyId: COMPANY_ID, branchId: branch.id, businessDate: end, shift: "COMPLETO",
      totalPoolCents: poolCents, distributedCents: poolCents, registeredBy: USER_ADMIN,
    }).returning();
    await db.insert(propinaAsignaciones).values({
      propinaId: pool.id, userId: branch.operatorId, hoursWorked: "8", points: "1",
      assignedAmountCents: poolCents,
    });
    const payrollCalc = await calculateEmployeePayroll(branch.operatorId, start, end);
    await db.insert(payrollPayslips).values({
      runId: payroll.id, userId: branch.operatorId,
      baseSalaryCents: payrollCalc.baseSalaryCents,
      propinasCents: payrollCalc.propinasCents, holidayPayCents: payrollCalc.holidayPayCents,
      overtimePayCents: payrollCalc.overtimePayCents,
      totalPercepcionesCents: payrollCalc.totalPercepcionesCents,
      totalDeduccionesCents: payrollCalc.totalDeduccionesCents, cfdiStatus: "PENDIENTE",
    });
    const gross = Number((cut.aggregatorSales as Record<string, number> | null)?.rappi ?? 0);
    const commission = Math.round(gross * (index === 1 ? 0.25 : 0.275) * 1.16);
    await db.insert(aggregatorSettlements).values({
      companyId: COMPANY_ID, branchId: branch.id, channel: "rappi", periodStart: end, periodEnd: end,
      grossSalesCents: gross, commissionCents: commission, netDepositedCents: gross - commission,
      posSalesCents: gross, varianceCents: 0, status: "RECONCILED",
    });
  }

  for (const extraUserId of [USER_SUPERVISOR, USER_GERENTE]) {
    const payrollCalc = await calculateEmployeePayroll(extraUserId, start, end);
    await db.insert(payrollPayslips).values({
      runId: payroll.id,
      userId: extraUserId,
      baseSalaryCents: payrollCalc.baseSalaryCents,
      propinasCents: payrollCalc.propinasCents,
      holidayPayCents: payrollCalc.holidayPayCents,
      overtimePayCents: payrollCalc.overtimePayCents,
      totalPercepcionesCents: payrollCalc.totalPercepcionesCents,
      totalDeduccionesCents: payrollCalc.totalDeduccionesCents,
      cfdiStatus: "PENDIENTE",
    });
  }

  const [idseFile] = await db.insert(imssFiles).values({
    companyId: COMPANY_ID,
    branchId: BRANCH_CONDESA,
    layout: "IDSE",
    layoutVersion: "IDSE_2025_v1",
    movementType: "ALTA",
    fechaMovimiento: start,
    fileName: `IDSE_ALTA_${start}.txt`,
    contentSha256: createHash("sha256").update(`IDSE-DEMO-${COMPANY_ID}-${start}`).digest("hex"),
    lineCount: 3,
    status: "ACEPTADO",
    acuseFolio: "IDSE-2026-994812",
    acuseReceivedAt: now,
    contentUnavailable: true,
    generatedBy: USER_ADMIN,
  }).returning();

  await db.insert(imssMovements).values([
    {
      companyId: COMPANY_ID,
      userId: USER_EMPLEADO_1,
      fileId: idseFile.id,
      movementType: "ALTA",
      movementCode: "08",
      effectiveDate: "2024-01-15",
      registroPatronal: "Y60-12345-10-9",
      baseSalaryCents: 35000,
      sdiCents: 36726,
      status: "CONFIRMADO",
      confirmedAt: now,
    },
    {
      companyId: COMPANY_ID,
      userId: USER_EMPLEADO_2,
      fileId: idseFile.id,
      movementType: "ALTA",
      movementCode: "08",
      effectiveDate: "2024-03-01",
      registroPatronal: "Y60-12345-10-9",
      baseSalaryCents: 32000,
      sdiCents: 33578,
      status: "CONFIRMADO",
      confirmedAt: now,
    },
    {
      companyId: COMPANY_ID,
      userId: USER_EMPLEADO_3,
      fileId: idseFile.id,
      movementType: "ALTA",
      movementCode: "08",
      effectiveDate: "2024-06-10",
      registroPatronal: "Y60-12345-10-9",
      baseSalaryCents: 28000,
      sdiCents: 29380,
      status: "CONFIRMADO",
      confirmedAt: now,
    },
    {
      companyId: COMPANY_ID,
      userId: USER_SUPERVISOR,
      movementType: "MOD_SALARIO",
      movementCode: "07",
      effectiveDate: start,
      registroPatronal: "Y60-12345-10-9",
      baseSalaryCents: 60000,
      sdiCents: 62958,
      status: "PENDIENTE",
    },
  ]);

  const currentYear = Number(end.slice(0, 4));
  const currentMonth = Number(end.slice(5, 7));
  const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;

  await db.insert(financialPeriods).values([
    {
      companyId: COMPANY_ID,
      year: prevYear,
      month: prevMonth,
      status: "CLOSED",
      closedBy: USER_SUPER_ADMIN,
      closedAt: new Date(now.getTime() - 10 * 86400000),
      notes: "Cierre contable mensual demo completado.",
    },
    {
      companyId: COMPANY_ID,
      year: currentYear,
      month: currentMonth,
      status: "OPEN",
    },
  ]);

  const allExpenses = await db.select().from(operatingExpenses).where(eq(operatingExpenses.companyId, COMPANY_ID));
  const approvedExpenses = allExpenses.filter((e) => e.status === "APPROVED");
  const paidExpense = allExpenses.find((e) => e.status === "PAID");
  const matchedInvoices = await db.select().from(invoices).where(and(
    eq(invoices.companyId, COMPANY_ID),
    eq(invoices.matchStatus, "MATCHED"),
  ));

  const counterparties = await db.select().from(payees).where(eq(payees.companyId, COMPANY_ID));
  const dek = await DekService.getDek(COMPANY_ID);
  const existingPayeeAccounts = await db.select({
    id: payeeBankAccounts.id,
    payeeId: payeeBankAccounts.payeeId,
    clabeLast4: payeeBankAccounts.clabeLast4,
  }).from(payeeBankAccounts).where(eq(payeeBankAccounts.companyId, COMPANY_ID));
  const payeeAccountByPayeeId = new Map<string, { id: string; clabeLast4: string }>(
    existingPayeeAccounts.map((a) => [a.payeeId, { id: a.id, clabeLast4: a.clabeLast4 }]),
  );
  for (const [index, payee] of counterparties.entries()) {
    if (payeeAccountByPayeeId.has(payee.id)) continue;
    const first17 = `012180${String(index + 1).padStart(11, "0")}`;
    const clabe = first17 + computeClabeCheckDigit(first17);
    const validation = validateClabe(clabe);
    if (!validation.ok) throw new Error("CLABE sintética demo inválida");
    const [acc] = await db.insert(payeeBankAccounts).values({
      companyId: COMPANY_ID, payeeId: payee.id, clabe: encryptColumnWithDek(clabe, dek),
      clabeLast4: validation.last4, clabeFingerprint: createHmac("sha256", dek).update(clabe).digest("hex"),
      bankCode: validation.bankCode, bankName: validation.bankName, accountHolderName: payee.name,
      status: "VERIFIED", registeredBy: USER_ADMIN, verifiedBy: USER_SUPER_ADMIN,
      verifiedAt: now, verificationMethod: "DEMO_SYNTHETIC",
      notes: "Cuenta sintética de demostración, sin verificación ni conexión bancaria real.",
    }).returning({ id: payeeBankAccounts.id, clabeLast4: payeeBankAccounts.clabeLast4 });
    payeeAccountByPayeeId.set(payee.id, acc);
  }

  const supplierAccounts = await db.select({
    id: supplierBankAccounts.id,
    supplierId: supplierBankAccounts.supplierId,
    clabeLast4: supplierBankAccounts.clabeLast4,
  }).from(supplierBankAccounts).where(eq(supplierBankAccounts.companyId, COMPANY_ID));
  const supplierAccountBySupplierId = new Map(supplierAccounts.map((a) => [a.supplierId, a]));

  // Asegurar cuenta bancaria propia (BBVA) antes de insertar corridas: el trigger
  // `payment_runs_source_guard` congela `source_bank_account_id` al momento del INSERT.
  const DEMO_SOURCE_ACCOUNT_NUMBER = "00034281917";
  let [companyAccount] = await db.select().from(companyBankAccounts)
    .where(and(eq(companyBankAccounts.companyId, COMPANY_ID), eq(companyBankAccounts.active, true)))
    .limit(1);
  if (!companyAccount) {
    [companyAccount] = await db.insert(companyBankAccounts).values({
      companyId: COMPANY_ID,
      label: "BBVA · Cuenta operativa demo",
      accountNumber: encryptColumnWithDek(DEMO_SOURCE_ACCOUNT_NUMBER, dek),
      accountLastFour: DEMO_SOURCE_ACCOUNT_NUMBER.slice(-4),
      accountFingerprint: createHmac("sha256", dek).update(DEMO_SOURCE_ACCOUNT_NUMBER).digest("hex"),
      bankCode: "012",
      bankName: "BBVA México",
      purpose: "MIXTO",
      openingBalanceCents: 15000000,
      openingAsOfDate: "2026-01-01",
      active: true,
      registeredBy: USER_ADMIN,
      notes: "Cuenta sintética de demostración: no requiere verificación bancaria real.",
    }).returning();
  }
  const sourceBankAccountId = companyAccount.id;

  // Ciclo de vida completo de Corridas de Pago con folios auditables (DRAFT, PENDING_APPROVAL, APPROVED, COMPLETED)
  // 1. Borrador (DRAFT-...): gastos CFE por revisar antes de enviar a firma
  const cfeExpense = approvedExpenses.find((e) => e.category === "SERVICIOS") ?? approvedExpenses[1];
  if (cfeExpense) {
    const acc = cfeExpense.payeeId ? payeeAccountByPayeeId.get(cfeExpense.payeeId) : undefined;
    const [draftRun] = await db.insert(paymentRuns).values({
      companyId: COMPANY_ID,
      branchId: cfeExpense.branchId,
      folio: draftFolio(),
      title: "Corrida borrador — Servicios básicos por programar",
      runDate: new Date(now.getTime() + 5 * 86400000),
      status: "DRAFT",
      totalAmountCents: cfeExpense.amount,
      sourceAccount: DEMO_SOURCE_ACCOUNT_NUMBER,
      sourceBankAccountId,
      preparedBy: USER_ADMIN,
    }).returning();
    await db.insert(paymentRunItems).values({
      paymentRunId: draftRun.id,
      itemType: "OPERATING_EXPENSE",
      referenceId: cfeExpense.id,
      amountCents: cfeExpense.amount,
      settlementStatus: "PENDING",
      payeeBankAccountId: acc?.id ?? null,
      clabeLast4Snapshot: acc?.clabeLast4 ?? null,
    });
  }

  // 2. Pendiente de aprobación (CP-CORP-...): Renta Roma lista para firma de Dirección
  const rentExpense = approvedExpenses.find((e) => e.category === "RENTA") ?? approvedExpenses[0];
  if (rentExpense) {
    const acc = rentExpense.payeeId ? payeeAccountByPayeeId.get(rentExpense.payeeId) : undefined;
    const cpPending = await nextFolio({ companyId: COMPANY_ID, branchId: null, docType: "CP" });
    const [pendingRun] = await db.insert(paymentRuns).values({
      companyId: COMPANY_ID,
      branchId: null,
      folio: cpPending.folio,
      title: "Corrida semanal — Arrendamiento por autorizar",
      runDate: new Date(now.getTime() + 3 * 86400000),
      status: "PENDING_APPROVAL",
      totalAmountCents: rentExpense.amount,
      sourceAccount: DEMO_SOURCE_ACCOUNT_NUMBER,
      sourceBankAccountId,
      preparedBy: USER_ADMIN,
    }).returning();
    await db.insert(paymentRunItems).values({
      paymentRunId: pendingRun.id,
      itemType: "OPERATING_EXPENSE",
      referenceId: rentExpense.id,
      amountCents: rentExpense.amount,
      settlementStatus: "PENDING",
      payeeBankAccountId: acc?.id ?? null,
      clabeLast4Snapshot: acc?.clabeLast4 ?? null,
    });
  }

  // 3. Aprobada (CP-POL-...): Factura conciliada lista para descarga de layout SPEI
  const invForApproved = matchedInvoices.find((i) => i.folio === "9842") ?? matchedInvoices[0];
  if (invForApproved) {
    const acc = invForApproved.supplierId ? supplierAccountBySupplierId.get(invForApproved.supplierId) : undefined;
    const cpApproved = await nextFolio({
      companyId: COMPANY_ID,
      branchId: invForApproved.branchId ?? BRANCH_POLANCO,
      docType: "CP",
    });
    const [approvedRun] = await db.insert(paymentRuns).values({
      companyId: COMPANY_ID,
      branchId: invForApproved.branchId ?? BRANCH_POLANCO,
      folio: cpApproved.folio,
      title: "Corrida proveedores — Facturas conciliadas para dispersión SPEI",
      runDate: new Date(now.getTime() + 1 * 86400000),
      status: "APPROVED",
      totalAmountCents: invForApproved.total,
      sourceAccount: DEMO_SOURCE_ACCOUNT_NUMBER,
      sourceBankAccountId,
      preparedBy: USER_ADMIN,
      approvedBy: USER_SUPER_ADMIN,
    }).returning();
    await db.insert(paymentRunItems).values({
      paymentRunId: approvedRun.id,
      itemType: "INVOICE",
      referenceId: invForApproved.id,
      amountCents: invForApproved.total,
      settlementStatus: "PENDING",
      bankAccountId: acc?.id ?? null,
      clabeLast4Snapshot: acc?.clabeLast4 ?? null,
    });
  }

  // 4. Completada / Liquidada (CP-CORP-...): Totalplay ya dispersada con comprobante SPEI
  if (paidExpense) {
    const acc = paidExpense.payeeId ? payeeAccountByPayeeId.get(paidExpense.payeeId) : undefined;
    const cpCompleted = await nextFolio({ companyId: COMPANY_ID, branchId: null, docType: "CP" });
    const settledAt = new Date(now.getTime() - 9 * 86400000);
    const [completedRun] = await db.insert(paymentRuns).values({
      companyId: COMPANY_ID,
      branchId: null,
      folio: cpCompleted.folio,
      title: "Corrida liquidada — Telecomunicaciones y servicios",
      runDate: settledAt,
      status: "COMPLETED",
      totalAmountCents: paidExpense.amount,
      sourceAccount: DEMO_SOURCE_ACCOUNT_NUMBER,
      sourceBankAccountId,
      preparedBy: USER_ADMIN,
      approvedBy: USER_SUPER_ADMIN,
    }).returning();
    await db.insert(paymentRunItems).values({
      paymentRunId: completedRun.id,
      itemType: "OPERATING_EXPENSE",
      referenceId: paidExpense.id,
      amountCents: paidExpense.amount,
      settlementStatus: "CONFIRMED",
      settledAt,
      settledBy: USER_SUPER_ADMIN,
      settlementReference: "SPEI-TPLAY-00981",
      settlementNotes: "Dispersión confirmada contra estado de cuenta BBVA demo.",
      payeeBankAccountId: acc?.id ?? null,
      clabeLast4Snapshot: acc?.clabeLast4 ?? null,
    });
  }

  await freezePnLPeriod(COMPANY_ID, start, end, USER_ADMIN);
}
