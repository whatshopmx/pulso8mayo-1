// Timbra CFDIs 4.0 reales en el sandbox de FiscalAPI para las Órdenes de Compra (OC),
// Órdenes de Servicio (OS) y Gastos Operativos (GO) del entorno demo, y los guarda
// en `invoices` + `cfdi_recibidos` vinculados a sus payees y documentos origen.
//
// Uso standalone:
//   npx tsx scripts/seed-fiscalapi-cfdis.ts
//
// Idempotente: si un documento ya tiene factura con UUID real (timbrado), se omite.

import "dotenv/config";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  cfdiRecibidos,
  companies,
  invoices,
  operatingExpenses,
  payees,
  purchaseOrders,
  serviceOrders,
  serviceProviders,
  suppliers,
  users,
} from "@/lib/db/schema";
import { DEFAULT_TEST_RECIPIENT, isFiscalApiConfigured } from "@/lib/fiscal/fiscalapi";
import { resolveTestPerson } from "@/lib/fiscal/sat-test-data";
import {
  stampExpenseInvoice,
  stampPurchaseOrderInvoice,
  stampServiceOrderInvoice,
  stampStandaloneInvoice,
} from "@/lib/services/fiscal-invoicing-service";

function centsFromPesos(pesos: number): number {
  return Math.round(pesos * 100);
}

function addDaysIso(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedFiscalApiCfdis(companyId: string) {
  if (!isFiscalApiConfigured()) {
    console.log("⚠ FiscalAPI no configurado (sin FISCALAPI_API_KEY/FISCALAPI_TENANT): omitiendo timbrado CFDI.");
    return { oc: 0, os: 0, go: 0 };
  }

  const recipient = resolveTestPerson(process.env.FISCALAPI_COMPANY_TEST_TIN) ?? DEFAULT_TEST_RECIPIENT;
  const allPayees = await db.select().from(payees).where(eq(payees.companyId, companyId));
  const payeeByTin = new Map(
    allPayees
      .filter((p) => p.taxId)
      .map((p) => [p.taxId!.trim().toUpperCase(), p]),
  );

  const allSuppliers = await db.select().from(suppliers).where(eq(suppliers.companyId, companyId));
  const supplierById = new Map(allSuppliers.map((s) => [s.id, s]));

  const allServiceProviders = await db
    .select()
    .from(serviceProviders)
    .where(eq(serviceProviders.companyId, companyId));
  const serviceProviderById = new Map(allServiceProviders.map((sp) => [sp.id, sp]));

  const companyUsers = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.companyId, companyId));
  const classifierUserId =
    companyUsers.find((u) => u.role === "ADMIN" || u.role === "SUPER_ADMIN")?.id ?? companyUsers[0]?.id;
  if (!classifierUserId) {
    throw new Error("No se encontró un usuario de la empresa para clasificar los CFDIs.");
  }

  let ocCount = 0;
  let osCount = 0;
  let goCount = 0;
  let standaloneCount = 0;

  // ── 1. Órdenes de Compra (OC) ──────────────────────────────────────────────
  const existingPoInvoices = await db
    .select({
      id: invoices.id,
      uuid: invoices.uuid,
      purchaseOrderId: invoices.purchaseOrderId,
      satStatus: invoices.satStatus,
    })
    .from(invoices)
    .where(and(eq(invoices.companyId, companyId), isNotNull(invoices.purchaseOrderId)));
  const stampedPoIds = new Set(
    existingPoInvoices.filter((i) => i.satStatus === "VIGENTE").map((i) => i.purchaseOrderId!),
  );
  const existingInvByPoId = new Map(existingPoInvoices.map((i) => [i.purchaseOrderId!, i]));

  const pos = await db
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.companyId, companyId),
        inArray(purchaseOrders.status, ["APPROVED", "SENT", "PARTIALLY_RECEIVED", "CLOSED"]),
      ),
    );

  console.log(`\n── Timbrando CFDIs para Órdenes de Compra (${pos.length} candidatas) ──`);
  for (const po of pos) {
    if (stampedPoIds.has(po.id)) {
      console.log(`  · OC ${po.poNumber}: ya tiene CFDI timbrado, omitiendo.`);
      continue;
    }
    const stamped = await stampPurchaseOrderInvoice(po.id);
    if (stamped.status !== "TIMBRADO" || !stamped.uuid) {
      console.warn(`  ✗ OC ${po.poNumber}: ${stamped.status} — ${stamped.message}`);
      continue;
    }

    const supplier = supplierById.get(po.supplierId);
    const issuerPerson = resolveTestPerson(stamped.issuerTin);
    const matchedPayee =
      (supplier?.payeeId ? allPayees.find((p) => p.id === supplier.payeeId) : undefined) ??
      (stamped.issuerTin ? payeeByTin.get(stamped.issuerTin.toUpperCase()) : undefined);

    const totalCents = centsFromPesos(stamped.stampedTotal ?? stamped.expectedTotal);
    const hasTax = (po.taxAmount ?? 0) > 0;
    const subtotalCents = hasTax ? Math.round(totalCents / 1.16) : totalCents;
    const taxCents = totalCents - subtotalCents;
    const nowIso = new Date().toISOString();

    const existingInv = existingInvByPoId.get(po.id);
    if (existingInv) {
      await db
        .update(invoices)
        .set({
          uuid: stamped.uuid,
          serie: "PO",
          folio: po.poNumber,
          destination: "INVENTORY_PURCHASE",
          classifiedAt: new Date(),
          classifiedBy: classifierUserId,
          classificationReason: `CFDI timbrado en FiscalAPI vinculado a OC ${po.poNumber}`,
          classificationSource: "CAPTURE",
          payeeId: matchedPayee?.id ?? null,
          subtotal: subtotalCents,
          taxAmount: taxCents,
          total: totalCents,
          matchStatus: "MATCHED",
          hasPriceDiscrepancy: false,
          hasQtyDiscrepancy: false,
          rfcEmisor: stamped.issuerTin ?? supplier?.taxId ?? "",
          nombreEmisor: issuerPerson?.legalName ?? supplier?.name ?? null,
          rfcReceptor: recipient.tin,
          nombreReceptor: recipient.legalName,
          satStatus: "VIGENTE",
          satCheckedAt: new Date(),
        })
        .where(eq(invoices.id, existingInv.id));

      if (existingInv.uuid && existingInv.uuid !== stamped.uuid) {
        await db
          .delete(cfdiRecibidos)
          .where(
            and(
              eq(cfdiRecibidos.companyId, companyId),
              eq(cfdiRecibidos.invoiceUuid, existingInv.uuid),
            ),
          );
      }
    } else {
      await db.insert(invoices).values({
        companyId,
        branchId: po.branchId,
        supplierId: po.supplierId,
        payeeId: matchedPayee?.id ?? null,
        purchaseOrderId: po.id,
        destination: "INVENTORY_PURCHASE",
        classifiedAt: new Date(),
        classifiedBy: classifierUserId,
        classificationReason: `CFDI timbrado en FiscalAPI vinculado a OC ${po.poNumber}`,
        classificationSource: "CAPTURE",
        uuid: stamped.uuid,
        serie: "PO",
        folio: po.poNumber,
        fecha: nowIso,
        dueDate: addDaysIso(15),
        subtotal: subtotalCents,
        taxAmount: taxCents,
        total: totalCents,
        currency: "MXN",
        rfcEmisor: stamped.issuerTin ?? supplier?.taxId ?? "",
        nombreEmisor: issuerPerson?.legalName ?? supplier?.name ?? null,
        rfcReceptor: recipient.tin,
        nombreReceptor: recipient.legalName,
        matchStatus: "MATCHED",
        satStatus: "VIGENTE",
        satCheckedAt: new Date(),
      });
    }

    await db
      .insert(cfdiRecibidos)
      .values({
        companyId,
        invoiceUuid: stamped.uuid,
        issuerTin: stamped.issuerTin ?? supplier?.taxId ?? "",
        issuerName: issuerPerson?.legalName ?? supplier?.name ?? null,
        recipientTin: recipient.tin,
        amountCents: totalCents,
        currency: "MXN",
        invoiceDate: new Date(),
        satCertificationDate: new Date(),
        conciliationStatus: "CONCILIADA",
        matchedSupplierId: po.supplierId,
        matchedPayeeId: matchedPayee?.id ?? null,
        matchedPurchaseOrderId: po.id,
        rawMetadata: { fiscalApiInvoiceId: stamped.invoiceId, source: "PURCHASE_ORDER", reference: po.poNumber },
      })
      .onConflictDoNothing();

    ocCount++;
    console.log(`  ✓ OC ${po.poNumber} → UUID ${stamped.uuid} (${stamped.issuerTin} · $${(totalCents / 100).toFixed(2)})`);
  }

  // ── 2. Órdenes de Servicio (OS) ────────────────────────────────────────────
  const existingOsInvoices = await db
    .select({ serviceOrderId: invoices.serviceOrderId })
    .from(invoices)
    .where(and(eq(invoices.companyId, companyId), isNotNull(invoices.serviceOrderId)));
  const stampedOsIds = new Set(existingOsInvoices.map((i) => i.serviceOrderId!));

  const osList = await db
    .select()
    .from(serviceOrders)
    .where(
      and(
        eq(serviceOrders.companyId, companyId),
        inArray(serviceOrders.status, ["APPROVED", "SCHEDULED", "IN_PROGRESS", "PENDING_CONFORMITY", "CLOSED"]),
      ),
    );

  console.log(`\n── Timbrando CFDIs para Órdenes de Servicio (${osList.length} candidatas) ──`);
  for (const os of osList) {
    if (!os.amount || os.amount <= 0) continue;
    if (stampedOsIds.has(os.id)) {
      console.log(`  · OS ${os.folio}: ya tiene CFDI asociado, omitiendo.`);
      continue;
    }
    const stamped = await stampServiceOrderInvoice(os.id);
    if (stamped.status !== "TIMBRADO" || !stamped.uuid) {
      console.warn(`  ✗ OS ${os.folio}: ${stamped.status} — ${stamped.message}`);
      continue;
    }

    const sp = os.serviceProviderId ? serviceProviderById.get(os.serviceProviderId) : undefined;
    const issuerPerson = resolveTestPerson(stamped.issuerTin);
    const matchedPayee =
      (stamped.issuerTin ? payeeByTin.get(stamped.issuerTin.toUpperCase()) : undefined) ??
      (sp?.taxId ? payeeByTin.get(sp.taxId.trim().toUpperCase()) : undefined);

    const totalCents = centsFromPesos(stamped.stampedTotal ?? stamped.expectedTotal);
    const subtotalCents = Math.round(totalCents / 1.16);
    const taxCents = totalCents - subtotalCents;

    await db.insert(invoices).values({
      companyId,
      branchId: os.branchId,
      supplierId: os.supplierId ?? null,
      payeeId: matchedPayee?.id ?? null,
      serviceOrderId: os.id,
      destination: "SERVICE_ORDER",
      classifiedAt: new Date(),
      classifiedBy: classifierUserId,
      classificationReason: `CFDI timbrado en FiscalAPI vinculado a OS ${os.folio}`,
      classificationSource: "CAPTURE" as const,
      uuid: stamped.uuid,
      serie: "OS",
      folio: os.folio,
      fecha: new Date().toISOString(),
      dueDate: addDaysIso(10),
      subtotal: subtotalCents,
      taxAmount: taxCents,
      total: totalCents,
      currency: "MXN",
      rfcEmisor: stamped.issuerTin ?? sp?.taxId ?? "",
      nombreEmisor: issuerPerson?.legalName ?? sp?.name ?? null,
      rfcReceptor: recipient.tin,
      nombreReceptor: recipient.legalName,
      matchStatus: "MATCHED",
      satStatus: "VIGENTE",
      satCheckedAt: new Date(),
      paymentStatus: "PENDING",
    });

    await db
      .insert(cfdiRecibidos)
      .values({
        companyId,
        invoiceUuid: stamped.uuid,
        issuerTin: stamped.issuerTin ?? sp?.taxId ?? "",
        issuerName: issuerPerson?.legalName ?? sp?.name ?? null,
        recipientTin: recipient.tin,
        amountCents: totalCents,
        currency: "MXN",
        invoiceDate: new Date(),
        satCertificationDate: new Date(),
        conciliationStatus: "CONCILIADA",
        matchedPayeeId: matchedPayee?.id ?? null,
        rawMetadata: { fiscalApiInvoiceId: stamped.invoiceId, source: "SERVICE_ORDER", serviceOrderId: os.id, folio: os.folio },
      })
      .onConflictDoNothing();

    osCount++;
    console.log(`  ✓ OS ${os.folio} → UUID ${stamped.uuid} (${stamped.issuerTin} · $${(totalCents / 100).toFixed(2)})`);
  }

  // ── 3. Gastos Operativos (GO) ──────────────────────────────────────────────
  const expenses = await db
    .select()
    .from(operatingExpenses)
    .where(
      and(
        eq(operatingExpenses.companyId, companyId),
        inArray(operatingExpenses.status, ["APPROVED", "PAID"]),
      ),
    );

  console.log(`\n── Timbrando CFDIs para Gastos Operativos (${expenses.length} candidatos) ──`);
  for (const exp of expenses) {
    if (exp.invoiceId) {
      console.log(`  · GO ${exp.folio ?? exp.id.slice(0, 8)}: ya tiene factura asociada, omitiendo.`);
      continue;
    }
    const stamped = await stampExpenseInvoice(exp.id);
    if (stamped.status !== "TIMBRADO" || !stamped.uuid) {
      console.warn(`  ✗ GO ${exp.folio ?? exp.description.slice(0, 24)}: ${stamped.status} — ${stamped.message}`);
      continue;
    }

    const issuerPerson = resolveTestPerson(stamped.issuerTin);
    const matchedPayee =
      (exp.payeeId ? allPayees.find((p) => p.id === exp.payeeId) : undefined) ??
      (stamped.issuerTin ? payeeByTin.get(stamped.issuerTin.toUpperCase()) : undefined);

    const totalCents = centsFromPesos(stamped.stampedTotal ?? stamped.expectedTotal);
    const subtotalCents = Math.round(totalCents / 1.16);
    const taxCents = totalCents - subtotalCents;

    const [createdInv] = await db
      .insert(invoices)
      .values({
        companyId,
        branchId: exp.branchId,
        payeeId: matchedPayee?.id ?? null,
        destination: matchedPayee?.id ? "OPERATING_EXPENSE" : "UNCLASSIFIED",
        ...(matchedPayee?.id
          ? {
              classifiedAt: new Date(),
              classifiedBy: classifierUserId,
              classificationReason: `CFDI timbrado en FiscalAPI vinculado a gasto ${exp.folio ?? exp.id.slice(0, 8)}`,
              classificationSource: "CAPTURE" as const,
            }
          : {}),
        uuid: stamped.uuid,
        serie: "GO",
        folio: exp.folio ?? exp.voucherReference ?? exp.id.slice(0, 8).toUpperCase(),
        fecha: new Date().toISOString(),
        dueDate: exp.dueDate ?? addDaysIso(7),
        subtotal: subtotalCents,
        taxAmount: taxCents,
        total: totalCents,
        currency: "MXN",
        rfcEmisor: stamped.issuerTin ?? matchedPayee?.taxId ?? "",
        nombreEmisor: issuerPerson?.legalName ?? matchedPayee?.name ?? null,
        rfcReceptor: recipient.tin,
        nombreReceptor: recipient.legalName,
        matchStatus: "MATCHED",
        satStatus: "VIGENTE",
        satCheckedAt: new Date(),
        paymentStatus: exp.status === "PAID" ? "PAID" : "PENDING",
        paidAt: exp.paidAt ?? null,
        paidBy: exp.paidBy ?? null,
      })
      .returning({ id: invoices.id });

    await db
      .update(operatingExpenses)
      .set({ invoiceId: createdInv.id, updatedAt: new Date() })
      .where(eq(operatingExpenses.id, exp.id));

    await db
      .insert(cfdiRecibidos)
      .values({
        companyId,
        invoiceUuid: stamped.uuid,
        issuerTin: stamped.issuerTin ?? matchedPayee?.taxId ?? "",
        issuerName: issuerPerson?.legalName ?? matchedPayee?.name ?? null,
        recipientTin: recipient.tin,
        amountCents: totalCents,
        currency: "MXN",
        invoiceDate: new Date(),
        satCertificationDate: new Date(),
        conciliationStatus: "CONCILIADA",
        matchedPayeeId: matchedPayee?.id ?? null,
        matchedExpenseId: exp.id,
        rawMetadata: { fiscalApiInvoiceId: stamped.invoiceId, source: "OPERATING_EXPENSE", folio: exp.folio },
      })
      .onConflictDoNothing();

    goCount++;
    console.log(`  ✓ GO ${exp.folio ?? exp.id.slice(0, 8)} → UUID ${stamped.uuid} (${stamped.issuerTin} · $${(totalCents / 100).toFixed(2)})`);
  }

  // ── 4. Facturas de proveedor sin OC/OS (standalone sin timbrar) ────────────
  const linkedExpenseInvoiceIds = new Set(
    expenses.map((e) => e.invoiceId).filter((id): id is string => Boolean(id)),
  );
  const standaloneInvs = await db
    .select()
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, companyId),
        isNull(invoices.purchaseOrderId),
        isNull(invoices.serviceOrderId),
        isNotNull(invoices.supplierId),
        isNull(invoices.satStatus),
      ),
    );

  const stampableStandalone = standaloneInvs.filter((inv) => !linkedExpenseInvoiceIds.has(inv.id));
  console.log(`\n── Timbrando CFDIs para Facturas de Proveedor sin OC (${stampableStandalone.length} candidatas) ──`);
  for (const inv of stampableStandalone) {
    const stamped = await stampStandaloneInvoice(inv.id);
    if (stamped.status !== "TIMBRADO" || !stamped.uuid) {
      console.warn(`  ✗ FAC ${inv.folio ?? inv.id.slice(0, 8)}: ${stamped.status} — ${stamped.message}`);
      continue;
    }

    const supplier = inv.supplierId ? supplierById.get(inv.supplierId) : undefined;
    const issuerPerson = resolveTestPerson(stamped.issuerTin);
    const matchedPayee =
      (supplier?.payeeId ? allPayees.find((p) => p.id === supplier.payeeId) : undefined) ??
      (stamped.issuerTin ? payeeByTin.get(stamped.issuerTin.toUpperCase()) : undefined);

    const totalCents = centsFromPesos(stamped.stampedTotal ?? stamped.expectedTotal);
    const hasTax = (inv.taxAmount ?? 0) > 0;
    const subtotalCents = hasTax ? Math.round(totalCents / 1.16) : totalCents;
    const taxCents = totalCents - subtotalCents;

    await db
      .update(invoices)
      .set({
        uuid: stamped.uuid,
        serie: inv.serie || "FA",
        destination: "INVENTORY_PURCHASE",
        classifiedAt: new Date(),
        classifiedBy: classifierUserId,
        classificationReason: `CFDI timbrado en FiscalAPI para factura ${inv.folio ?? inv.id.slice(0, 8)}`,
        classificationSource: "CAPTURE",
        payeeId: matchedPayee?.id ?? null,
        subtotal: subtotalCents,
        taxAmount: taxCents,
        total: totalCents,
        rfcEmisor: stamped.issuerTin ?? supplier?.taxId ?? "",
        nombreEmisor: issuerPerson?.legalName ?? supplier?.name ?? null,
        rfcReceptor: recipient.tin,
        nombreReceptor: recipient.legalName,
        satStatus: "VIGENTE",
        satCheckedAt: new Date(),
      })
      .where(eq(invoices.id, inv.id));

    if (inv.uuid && inv.uuid !== stamped.uuid) {
      await db
        .delete(cfdiRecibidos)
        .where(and(eq(cfdiRecibidos.companyId, companyId), eq(cfdiRecibidos.invoiceUuid, inv.uuid)));
    }

    await db
      .insert(cfdiRecibidos)
      .values({
        companyId,
        invoiceUuid: stamped.uuid,
        issuerTin: stamped.issuerTin ?? supplier?.taxId ?? "",
        issuerName: issuerPerson?.legalName ?? supplier?.name ?? null,
        recipientTin: recipient.tin,
        amountCents: totalCents,
        currency: "MXN",
        invoiceDate: new Date(),
        satCertificationDate: new Date(),
        conciliationStatus: "CONCILIADA",
        matchedSupplierId: inv.supplierId,
        matchedPayeeId: matchedPayee?.id ?? null,
        rawMetadata: { fiscalApiInvoiceId: stamped.invoiceId, source: "STANDALONE_INVOICE", folio: inv.folio },
      })
      .onConflictDoNothing();

    standaloneCount++;
    console.log(`  ✓ FAC ${inv.folio ?? inv.id.slice(0, 8)} → UUID ${stamped.uuid} (${stamped.issuerTin} · $${(totalCents / 100).toFixed(2)})`);
  }

  console.log(`\n✓ CFDIs FiscalAPI timbrados y vinculados: ${ocCount} OC, ${osCount} OS, ${goCount} GO, ${standaloneCount} FAC.`);
  return { oc: ocCount, os: osCount, go: goCount, standalone: standaloneCount };
}

if (require.main === module) {
  (async () => {
    const [company] = await db.select().from(companies).limit(1);
    if (!company) {
      console.error("✗ No hay empresas en la BD.");
      process.exit(1);
    }
    await seedFiscalApiCfdis(company.id);
    process.exit(0);
  })().catch((err) => {
    console.error("✗ Error timbrando CFDIs demo:", err);
    process.exit(1);
  });
}
