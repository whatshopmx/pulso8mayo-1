// M15 → M16: Cuentas por Pagar.
//
// "Una vez conciliada la factura, entra al calendario de pagos con fecha de
// vencimiento" (diseño §M15). Hasta la migración 0040 eso no podía existir:
// `invoices` no tenía ni vencimiento ni estatus de pago, y `suppliers` no tenía
// días de crédito, así que no había forma de saber qué se debe ni cuándo.
//
// Este servicio junta las dos obligaciones que el dueño vive como "lo que
// debo": los CFDI recibidos sin pagar y los gastos operativos ya autorizados
// que todavía no salen de la cuenta. La nómina NO entra aquí — se proyecta en
// `cash-flow-service` desde los contratos vigentes, y mezclarla haría que el
// total de "por pagar a proveedores" dejara de ser comparable con la realidad.

import { db } from "@/lib/db";
import { invoices, operatingExpenses, suppliers, branches, payees, supplierBankAccounts, payeeBankAccounts, recurringContracts, recurringPayables, serviceOrders, serviceProviders } from "@/lib/db/schema";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { expenseOutstandingCents, invoiceOutstandingCents } from "./payable-balances";
import { invoiceCounterpartyId, isStandalonePurchaseInvoice, recurringEstimateNotReplacedByExpense } from "./invoice-financial-source";
import {
  AGING_BUCKET_ORDER,
  PAYABLES_ITEMS_LIMIT,
  bucketFor,
  type AccountsPayableResult,
  type BucketTotal,
  type CounterpartyTotal,
  type PayableItem,
} from "@/lib/services/accounts-payable-types";

export type {
  AccountsPayableResult,
  PayableItem,
  PayableSource,
} from "@/lib/services/accounts-payable-types";

export interface AccountsPayableFilter {
  companyId: string;
  branchId?: string;
  supplierId?: string;
  /**
   * Filtra por la contraparte (payee) que agrupa la deuda: facturas con
   * identidad directa o proveedor enlazado a este payee, y gastos
   * operativos capturados directamente contra él. A diferencia de
   * `supplierId`, sí incluye gastos operativos — es justo el cruce que unifica
   * las dos identidades bajo "a quién le debo".
   */
  payeeId?: string;
  /**
   * A19 — Cota del detalle. Los agregados se calculan sobre **todas** las
   * partidas y el corte se aplica al final, así que acotar no cambia ni un
   * total ni un tramo de antigüedad: sólo cuántas filas viajan.
   */
  itemsLimit?: number;
}

/** Días entre hoy y una fecha `YYYY-MM-DD`. Negativo = ya pasó. */
function daysUntil(day: string, todayMs: number): number {
  const target = new Date(`${day}T00:00:00Z`).getTime();
  return Math.round((target - todayMs) / 86_400_000);
}

export async function getAccountsPayable(
  filter: AccountsPayableFilter,
): Promise<AccountsPayableResult> {
  const today = new Date().toISOString().slice(0, 10);
  const todayMs = new Date(`${today}T00:00:00Z`).getTime();

  const invoiceConditions = [
    eq(invoices.companyId, filter.companyId),
    isStandalonePurchaseInvoice(),
  ];
  if (filter.branchId) invoiceConditions.push(eq(invoices.branchId, filter.branchId));
  if (filter.supplierId) invoiceConditions.push(eq(invoices.supplierId, filter.supplierId));
  if (filter.payeeId) invoiceConditions.push(eq(invoiceCounterpartyId(), filter.payeeId));

  const expenseConditions = [
    eq(operatingExpenses.companyId, filter.companyId),
    // APPROVED = autorizado y sin pagar. PENDING_APPROVAL todavía no es un
    // compromiso firme (puede rechazarse) y ya aparece en el panel de atención
    // de la portada; contarlo aquí inflaría la deuda con dinero que quizá no salga.
    eq(operatingExpenses.status, "APPROVED"),
  ];
  if (filter.branchId) expenseConditions.push(eq(operatingExpenses.branchId, filter.branchId));
  if (filter.payeeId) expenseConditions.push(eq(operatingExpenses.payeeId, filter.payeeId));

  // Estimados de contratos recurrentes sin CFDI todavía. Filas OPEN — las
  // INVOICED ya pesan como factura real (fuente INVOICE) y contarlas aquí
  // duplicaria el aging del mismo período.
  const recurringConditions = [
    eq(recurringPayables.companyId, filter.companyId),
    eq(recurringPayables.status, "OPEN"),
    recurringEstimateNotReplacedByExpense(),
  ];
  if (filter.branchId) {
    recurringConditions.push(
      // Con alcance de sucursal entran los suyos y los corporativos: la
      // renta del local se paga aunque el contrato esté a nombre del grupo.
      or(eq(recurringPayables.branchId, filter.branchId), isNull(recurringPayables.branchId))
    );
  }
  if (filter.supplierId) {
    recurringConditions.push(eq(recurringPayables.supplierId, filter.supplierId));
  }
  if (filter.payeeId) {
    recurringConditions.push(sql`coalesce(${recurringContracts.payeeId}, ${suppliers.payeeId}) = ${filter.payeeId}`);
  }

  // Órdenes de servicio con CFDI (`destination = 'SERVICE_ORDER'`) pendiente de pago.
  const serviceOrderConditions = [
    eq(invoices.companyId, filter.companyId),
    eq(invoices.destination, "SERVICE_ORDER"),
    eq(invoices.paymentStatus, "PENDING"),
    sql`coalesce(${invoices.satStatus}, '') <> 'CANCELADO'`,
    eq(serviceOrders.companyId, filter.companyId),
    sql`${serviceOrders.status} NOT IN ('REJECTED', 'CANCELLED')`,
  ];
  if (filter.branchId) serviceOrderConditions.push(eq(serviceOrders.branchId, filter.branchId));
  if (filter.payeeId) {
    serviceOrderConditions.push(
      sql`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId}) = ${filter.payeeId}`,
    );
  }
  if (filter.supplierId) serviceOrderConditions.push(eq(serviceOrders.supplierId, filter.supplierId));

  const [invoiceRows, expenseRows, serviceOrderRows, recurringRows] = await Promise.all([
    db
      .select({
        id: invoices.id,
        destination: invoices.destination,
        folio: invoices.folio,
        serie: invoices.serie,
        fecha: invoices.fecha,
        total: invoiceOutstandingCents(),
        dueDate: invoices.dueDate,
        supplierId: invoices.supplierId,
        supplierName: suppliers.name,
        payeeId: invoiceCounterpartyId(),
        payeeName: payees.name,
        nombreEmisor: invoices.nombreEmisor,
        rfcEmisor: invoices.rfcEmisor,
        branchId: invoices.branchId,
        branchName: branches.name,
        matchStatus: invoices.matchStatus,
        hasPriceDiscrepancy: invoices.hasPriceDiscrepancy,
        hasQtyDiscrepancy: invoices.hasQtyDiscrepancy,
      })
      .from(invoices)
      .leftJoin(suppliers, and(eq(invoices.supplierId, suppliers.id), eq(suppliers.companyId, filter.companyId)))
      .leftJoin(payees, and(eq(invoiceCounterpartyId(), payees.id), eq(payees.companyId, filter.companyId)))
      .leftJoin(branches, eq(invoices.branchId, branches.id))
      .where(and(...invoiceConditions)),

    // El filtro por proveedor no aplica a gastos operativos: no tienen
    // proveedor asociado. Cuando se filtra por uno, se omiten por completo en
    // vez de mostrarse como si pertenecieran a ese proveedor.
    filter.supplierId
      ? Promise.resolve([])
      : db
          .select({
            id: operatingExpenses.id,
            folio: operatingExpenses.folio,
            description: operatingExpenses.description,
            category: operatingExpenses.category,
            amount: expenseOutstandingCents(),
            dueDate: operatingExpenses.dueDate,
            branchId: operatingExpenses.branchId,
            branchName: branches.name,
            payeeId: operatingExpenses.payeeId,
            payeeName: payees.name,
          })
          .from(operatingExpenses)
          .leftJoin(branches, eq(operatingExpenses.branchId, branches.id))
          .leftJoin(payees, eq(operatingExpenses.payeeId, payees.id))
          .where(and(...expenseConditions)),

    db
      .select({
        serviceOrderId: serviceOrders.id,
        serviceOrderFolio: serviceOrders.folio,
        serviceOrderStatus: serviceOrders.status,
        serviceOrderScope: serviceOrders.scope,
        invoiceId: invoices.id,
        invoiceFolio: invoices.folio,
        invoiceSerie: invoices.serie,
        invoiceFecha: invoices.fecha,
        total: invoices.total,
        dueDate: invoices.dueDate,
        payeeId: sql<string | null>`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId})`,
        payeeName: payees.name,
        nombreEmisor: invoices.nombreEmisor,
        rfcEmisor: invoices.rfcEmisor,
        branchId: serviceOrders.branchId,
        branchName: branches.name,
      })
      .from(invoices)
      .innerJoin(serviceOrders, eq(invoices.serviceOrderId, serviceOrders.id))
      .leftJoin(serviceProviders, eq(serviceOrders.serviceProviderId, serviceProviders.id))
      .leftJoin(
        payees,
        and(
          sql`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId}) = ${payees.id}`,
          eq(payees.companyId, filter.companyId),
        ),
      )
      .leftJoin(branches, eq(serviceOrders.branchId, branches.id))
      .where(and(...serviceOrderConditions)),

    db
      .select({
        id: recurringPayables.id,
        label: recurringPayables.label,
        contractType: recurringPayables.contractType,
        periodKey: recurringPayables.periodKey,
        estimatedAmountCents: recurringPayables.estimatedAmountCents,
        dueDate: recurringPayables.dueDate,
        supplierId: recurringPayables.supplierId,
        supplierName: suppliers.name,
        payeeId: sql<string | null>`coalesce(${recurringContracts.payeeId}, ${suppliers.payeeId})`,
        payeeName: payees.name,
        branchId: recurringPayables.branchId,
        branchName: branches.name,
      })
      .from(recurringPayables)
      .leftJoin(recurringContracts, eq(recurringPayables.contractId, recurringContracts.id))
      .leftJoin(suppliers, eq(recurringPayables.supplierId, suppliers.id))
      .leftJoin(
        payees,
        and(
          sql`coalesce(${recurringContracts.payeeId}, ${suppliers.payeeId}) = ${payees.id}`,
          eq(payees.companyId, filter.companyId),
        ),
      )
      .leftJoin(branches, eq(recurringPayables.branchId, branches.id))
      .where(and(...recurringConditions)),
  ]);

  const supplierIds = Array.from(
    new Set(invoiceRows.map((r) => r.supplierId).filter((id): id is string => Boolean(id)))
  );
  const allPayeeIds = Array.from(
    new Set([
      ...expenseRows.map((r) => r.payeeId),
      ...serviceOrderRows.map((r) => r.payeeId),
    ].filter((id): id is string => Boolean(id)))
  );

  const [supplierAccounts, payeeAccounts] = await Promise.all([
    supplierIds.length > 0
      ? db
          .select({
            supplierId: supplierBankAccounts.supplierId,
            status: supplierBankAccounts.status,
          })
          .from(supplierBankAccounts)
          .where(
            and(
              eq(supplierBankAccounts.companyId, filter.companyId),
              inArray(supplierBankAccounts.supplierId, supplierIds),
              eq(supplierBankAccounts.active, true)
            )
          )
      : Promise.resolve([]),
    allPayeeIds.length > 0
      ? db
          .select({
            payeeId: payeeBankAccounts.payeeId,
            status: payeeBankAccounts.status,
          })
          .from(payeeBankAccounts)
          .where(
            and(
              eq(payeeBankAccounts.companyId, filter.companyId),
              inArray(payeeBankAccounts.payeeId, allPayeeIds),
              eq(payeeBankAccounts.active, true)
            )
          )
      : Promise.resolve([]),
  ]);

  const supplierAccountStatusMap = new Map<string, "VERIFIED" | "UNVERIFIED" | "MISSING">();
  for (const acc of supplierAccounts) {
    if (acc.status === "VERIFIED") {
      supplierAccountStatusMap.set(acc.supplierId, "VERIFIED");
    } else if (supplierAccountStatusMap.get(acc.supplierId) !== "VERIFIED") {
      supplierAccountStatusMap.set(acc.supplierId, "UNVERIFIED");
    }
  }

  const payeeAccountStatusMap = new Map<string, "VERIFIED" | "UNVERIFIED" | "MISSING">();
  for (const acc of payeeAccounts) {
    if (acc.status === "VERIFIED") {
      payeeAccountStatusMap.set(acc.payeeId, "VERIFIED");
    } else if (payeeAccountStatusMap.get(acc.payeeId) !== "VERIFIED") {
      payeeAccountStatusMap.set(acc.payeeId, "UNVERIFIED");
    }
  }

  const items: PayableItem[] = [];
  let missingDueDateCount = 0;

  for (const row of invoiceRows) {
    if (row.total <= 0) continue;
    const due = row.dueDate ?? null;
    if (due === null) missingDueDateCount++;
    const days = due ? daysUntil(due, todayMs) : null;

    // El folio identifica la factura ante el proveedor; sin él, la serie o el
    // RFC emisor son lo único con lo que alguien puede buscarla.
    const reference =
      [row.serie, row.folio].filter(Boolean).join("-") || `CFDI de ${row.rfcEmisor}`;

    const hasDiscrepancy = Boolean(row.hasPriceDiscrepancy || row.hasQtyDiscrepancy);
    const is3WayBlocked =
      (hasDiscrepancy || row.matchStatus === "DISCREPANCY") &&
      row.matchStatus !== "EXCEPTION_APPROVED";

    let bankAccountStatus: "VERIFIED" | "MISSING" | "UNVERIFIED" = "MISSING";
    if (row.supplierId) {
      bankAccountStatus = supplierAccountStatusMap.get(row.supplierId) ?? "MISSING";
    }

    let canPay = true;
    let blockedReason: string | null = null;

    if (is3WayBlocked) {
      canPay = false;
      blockedReason = "Bloqueada por discrepancia en 3-Way Match sin autorización de excepción";
    } else if (!due) {
      canPay = false;
      blockedReason = "Falta fecha de vencimiento. Captúrala antes de programar el pago.";
    } else if (!row.supplierId) {
      canPay = false;
      blockedReason = "Factura sin proveedor asignado";
    } else if (bankAccountStatus === "MISSING") {
      canPay = false;
      blockedReason = "Proveedor sin cuenta bancaria CLABE registrada";
    } else if (bankAccountStatus === "UNVERIFIED") {
      canPay = false;
      blockedReason = "Cuenta bancaria del proveedor pendiente de verificación CEP";
    }

    items.push({
      id: row.id,
      source: "INVOICE",
      invoiceId: row.id,
      emissionDate: row.fecha ? row.fecha.slice(0, 10) : null,
      invoiceDestination: row.destination ?? "UNCLASSIFIED",
      reference,
      folio: [row.serie, row.folio].filter(Boolean).join("-") || null,
      counterparty: row.payeeName ?? row.supplierName ?? row.nombreEmisor ?? row.rfcEmisor,
      supplierId: row.supplierId,
      payeeId: row.payeeId ?? null,
      branchId: row.branchId,
      branchName: row.branchName,
      amountCents: row.total,
      dueDate: due,
      daysUntilDue: days,
      bucket: bucketFor(days),
      matchStatus: row.matchStatus,
      hasDiscrepancy,
      bankAccountStatus,
      canPay,
      blockedReason,
    });
  }

  for (const row of expenseRows) {
    if (row.amount <= 0) continue;
    const due = row.dueDate ?? null;
    if (due === null) missingDueDateCount++;
    const days = due ? daysUntil(due, todayMs) : null;

    // Fase payees: la contraparte real del gasto ("Inmobiliaria X") vence a
    // la categoría ("RENTA") como la identidad que la CxP muestra y agrupa.
    // El gasto casual — taxi, hielo, plomero— no tiene payee y cae a categoría,
    // que es lo que decía el comportamiento anterior.
    const counterparty = row.payeeName ?? row.category;

    let bankAccountStatus: "VERIFIED" | "MISSING" | "UNVERIFIED" = "MISSING";
    if (row.payeeId) {
      bankAccountStatus = payeeAccountStatusMap.get(row.payeeId) ?? "MISSING";
    }

    let canPay = true;
    let blockedReason: string | null = null;

    if (!due) {
      canPay = false;
      blockedReason = "Gasto sin fecha de vencimiento. Captúrala antes de programar el pago.";
    } else if (!row.payeeId) {
      canPay = false;
      blockedReason = "Gasto operativo sin contraparte (payee) asignada";
    } else if (bankAccountStatus === "MISSING") {
      canPay = false;
      blockedReason = "Contraparte sin cuenta bancaria CLABE registrada";
    } else if (bankAccountStatus === "UNVERIFIED") {
      canPay = false;
      blockedReason = "Cuenta bancaria de la contraparte pendiente de verificación CEP";
    }

    items.push({
      id: row.id,
      source: "OPERATING_EXPENSE",
      invoiceId: null,
      emissionDate: null,
      reference: row.description,
      folio: row.folio ?? null,
      counterparty,
      supplierId: null,
      payeeId: row.payeeId ?? null,
      branchId: row.branchId,
      branchName: row.branchName,
      amountCents: row.amount,
      dueDate: due,
      daysUntilDue: days,
      bucket: bucketFor(days),
      matchStatus: null,
      hasDiscrepancy: false,
      bankAccountStatus,
      canPay,
      blockedReason,
    });
  }

  for (const row of serviceOrderRows) {
    if (row.total <= 0) continue;
    const due = row.dueDate ?? null;
    if (due === null) missingDueDateCount++;
    const days = due ? daysUntil(due, todayMs) : null;

    const invoiceRef = [row.invoiceSerie, row.invoiceFolio].filter(Boolean).join("-");
    const reference = row.serviceOrderScope
      ? `${row.serviceOrderFolio} · ${row.serviceOrderScope}`
      : invoiceRef
        ? `${row.serviceOrderFolio} (CFDI ${invoiceRef})`
        : row.serviceOrderFolio;

    const counterparty = row.payeeName ?? row.nombreEmisor ?? row.rfcEmisor;

    let bankAccountStatus: "VERIFIED" | "MISSING" | "UNVERIFIED" = "MISSING";
    if (row.payeeId) {
      bankAccountStatus = payeeAccountStatusMap.get(row.payeeId) ?? "MISSING";
    }

    let canPay = true;
    let blockedReason: string | null = null;

    if (row.serviceOrderStatus !== "CLOSED") {
      canPay = false;
      blockedReason = `Orden de servicio pendiente de cierre/conformidad (${row.serviceOrderStatus})`;
    } else if (!due) {
      canPay = false;
      blockedReason = "Factura de orden de servicio sin fecha de vencimiento. Captúrala antes de programar el pago.";
    } else if (!row.payeeId) {
      canPay = false;
      blockedReason = "Orden de servicio sin contraparte (payee) asignada";
    } else if (bankAccountStatus === "MISSING") {
      canPay = false;
      blockedReason = "Contraparte sin cuenta bancaria CLABE registrada";
    } else if (bankAccountStatus === "UNVERIFIED") {
      canPay = false;
      blockedReason = "Cuenta bancaria de la contraparte pendiente de verificación CEP";
    }

    items.push({
      id: row.serviceOrderId,
      source: "SERVICE_ORDER",
      invoiceId: row.invoiceId,
      emissionDate: row.invoiceFecha ? row.invoiceFecha.slice(0, 10) : null,
      invoiceDestination: "SERVICE_ORDER",
      reference,
      folio: row.serviceOrderFolio,
      counterparty,
      supplierId: null,
      payeeId: row.payeeId ?? null,
      branchId: row.branchId,
      branchName: row.branchName,
      amountCents: row.total,
      dueDate: due,
      daysUntilDue: days,
      bucket: bucketFor(days),
      matchStatus: null,
      hasDiscrepancy: false,
      bankAccountStatus,
      canPay,
      blockedReason,
    });
  }

  // La obligación estimada es deuda mientras no llegue el CFDI: el aging la
  // califica con su dueDate y agrupa por proveedor del contrato. canPay es
  // SIEMPRE false: dispersar un monto estimado viola el control de origen —
  // desembolso sólo con CFDI. La propia fila lo dice.
  for (const row of recurringRows) {
    const due = row.dueDate ?? null;
    if (due === null) missingDueDateCount++;
    const days = due ? daysUntil(due, todayMs) : null;

    items.push({
      id: row.id,
      source: "RECURRING_ESTIMATE",
      reference: `${row.label} · ${row.periodKey}`,
      counterparty: row.payeeName ?? row.supplierName ?? row.label,
      supplierId: row.supplierId,
      payeeId: row.payeeId ?? null,
      branchId: row.branchId,
      branchName: row.branchName,
      amountCents: row.estimatedAmountCents,
      dueDate: due,
      daysUntilDue: days,
      bucket: bucketFor(days),
      matchStatus: null,
      hasDiscrepancy: false,
      bankAccountStatus: undefined,
      canPay: false,
      blockedReason: "Obligación estimada: programa el pago con el CFDI cuando llegue",
    });
  }

  // Lo más urgente arriba: primero lo vencido, y dentro de cada tramo lo de
  // mayor monto. Las partidas sin fecha van al final, ya contadas aparte.
  items.sort((a, b) => {
    const bucketDiff =
      AGING_BUCKET_ORDER.indexOf(a.bucket) - AGING_BUCKET_ORDER.indexOf(b.bucket);
    if (bucketDiff !== 0) return bucketDiff;
    if (a.daysUntilDue !== null && b.daysUntilDue !== null && a.daysUntilDue !== b.daysUntilDue) {
      return a.daysUntilDue - b.daysUntilDue;
    }
    return b.amountCents - a.amountCents;
  });

  // --- Agregados ------------------------------------------------------------
  const bucketMap = new Map<string, BucketTotal>(
    AGING_BUCKET_ORDER.map((bucket) => [bucket, { bucket, cents: 0, count: 0 }]),
  );
  const counterpartyMap = new Map<string, CounterpartyTotal>();

  let totalCents = 0;
  let overdueCents = 0;
  let overdueCount = 0;
  let dueThisWeekCents = 0;

  for (const item of items) {
    totalCents += item.amountCents;

    const bucket = bucketMap.get(item.bucket)!;
    bucket.cents += item.amountCents;
    bucket.count += 1;

    if (item.bucket === "OVERDUE") {
      overdueCents += item.amountCents;
      overdueCount += 1;
    } else if (item.bucket === "DUE_7") {
      dueThisWeekCents += item.amountCents;
    }

    // La llave de agrupación separa los tres orígenes de identidad para que
    // nunca colisionen entre sí: un proveedor (factura), un payee (gasto con
    // contraparte) y una categoría (gasto casual) viven en espacios distintos.
    const key = item.payeeId ? `payee:${item.payeeId}` : item.supplierId ? `supplier:${item.supplierId}` : `label:${item.counterparty}`;
    const existing = counterpartyMap.get(key);
    if (existing) {
      existing.totalCents += item.amountCents;
      existing.count += 1;
      if (item.bucket === "OVERDUE") existing.overdueCents += item.amountCents;
    } else {
      counterpartyMap.set(key, {
        supplierId: item.supplierId,
        payeeId: item.payeeId,
        name: item.counterparty,
        totalCents: item.amountCents,
        overdueCents: item.bucket === "OVERDUE" ? item.amountCents : 0,
        count: 1,
      });
    }
  }

  const itemsLimit = filter.itemsLimit ?? PAYABLES_ITEMS_LIMIT;

  return {
    // El corte va aquí, después de recorrer todo `items` para los agregados.
    items: items.slice(0, itemsLimit),
    itemsTotal: items.length,
    totalCents,
    confirmedCents: items.filter(i => i.source !== "RECURRING_ESTIMATE").reduce((sum, i) => sum + i.amountCents, 0),
    confirmedOverdueCents: items.filter(i => i.source !== "RECURRING_ESTIMATE" && i.bucket === "OVERDUE").reduce((sum, i) => sum + i.amountCents, 0),
    estimatedCents: items.filter(i => i.source === "RECURRING_ESTIMATE").reduce((sum, i) => sum + i.amountCents, 0),
    overdueCents,
    overdueCount,
    dueThisWeekCents,
    buckets: AGING_BUCKET_ORDER.map((b) => bucketMap.get(b)!).filter((b) => b.count > 0),
    byCounterparty: [...counterpartyMap.values()].sort((a, b) => {
      // Quien más te tiene vencido va primero; a igualdad, quien más te debe.
      if (b.overdueCents !== a.overdueCents) return b.overdueCents - a.overdueCents;
      return b.totalCents - a.totalCents;
    }),
    missingDueDateCount,
  };
}

// NOTA — aquí vivían `markInvoicePaid` y `markExpensePaid`.
//
// Se retiraron junto con el POST de `/api/finance/payables`. Marcaban una
// partida como pagada en una sola escritura, con permiso de GERENTE, saltándose
// los cuatro controles que definen el módulo de tesorería
// (`docs/plan-cuentas-por-pagar-reconciliado.md`):
//
//   1. la regla de umbral que decide QUIÉN puede autorizar ese monto,
//   2. la doble firma cuando el monto la exige,
//   3. el lote, que congela la CLABE verificada del proveedor al cerrarse,
//   4. la conciliación contra el movimiento bancario — "ejecutado" no es
//      "conciliado": lo primero es lo que el sistema cree, lo segundo es lo que
//      el banco confirma.
//
// El registro de pagos regresa con el flujo completo (paso 5 del plan). Hasta
// entonces esta superficie es de solo lectura: es preferible que el pago se
// siga registrando fuera del sistema a que el sistema afirme un control que no
// tiene.

/** Días de crédito por proveedor, para recalcular vencimientos al capturarlos. */
export async function updateSupplierPaymentTerms(
  companyId: string,
  supplierId: string,
  paymentTermsDays: number,
) {
  const [updated] = await db
    .update(suppliers)
    .set({ paymentTermsDays, updatedAt: new Date() })
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.companyId, companyId)))
    .returning();

  if (!updated) return null;

  // Los vencimientos ya calculados con los términos viejos quedarían mintiendo.
  // Solo se recalculan los que siguen sin pagarse: reescribir el vencimiento de
  // una factura liquidada cambiaría el historial.
  await db
    .update(invoices)
    .set({
      // `::integer` explícito: sin él el parámetro viaja como `unknown` y
      // Postgres no puede elegir entre `date + integer` y `date + interval`
      // ("operator is not unique: date + unknown"). Esta función nunca se había
      // ejecutado —estaba definida y sin llamadores—, así que el error salió a
      // la luz al conectarla con la edición de proveedores.
      dueDate: sql`(substring(${invoices.fecha} from 1 for 10)::date + ${paymentTermsDays}::integer)`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(invoices.companyId, companyId),
        eq(invoices.supplierId, supplierId),
        eq(invoices.paymentStatus, "PENDING"),
        sql`substring(${invoices.fecha} from 1 for 10) ~ '^\\d{4}-\\d{2}-\\d{2}$'`,
      ),
    );

  return updated;
}
