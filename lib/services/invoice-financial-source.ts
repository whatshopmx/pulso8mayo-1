import { and, eq, inArray, sql } from "drizzle-orm";
import { invoices, operatingExpenses, recurringContracts, recurringPayables, suppliers } from "@/lib/db/schema";

/**
 * Destinos que pueden sostener una deuda de compra. `UNCLASSIFIED` conserva la
 * elegibilidad histórica hasta la revisión de T12; `OPERATING_EXPENSE` nunca
 * entra, porque su gasto es la fuente única de la obligación.
 */
export const PURCHASE_ELIGIBLE_DESTINATIONS = ["UNCLASSIFIED", "INVENTORY_PURCHASE"] as const;

/**
 * La factura operativa y la de orden de servicio tienen su propio circuito:
 * nunca son deuda de compra de inventario. UNCLASSIFIED conserva el tratamiento
 * histórico hasta T12, salvo cuando ya está ligada a un gasto o a una OS.
 */
export function isStandalonePurchaseInvoice() {
  return and(
    eq(invoices.paymentStatus, "PENDING"),
    inArray(invoices.destination, [...PURCHASE_ELIGIBLE_DESTINATIONS]),
    sql`${invoices.serviceOrderId} is null`,
    sql`not exists (select 1 from ${operatingExpenses} e
      where e.company_id = ${invoices.companyId} and e.invoice_id = ${invoices.id})`,
  );
}

/** Identidad explícita primero; proveedor solo como compatibilidad histórica. */
export function invoiceCounterpartyId() {
  return sql<string | null>`coalesce(${invoices.payeeId}, ${suppliers.payeeId})`;
}

/** Evita duplicar el estimado durante el intervalo anterior al sync del cron. */
export function recurringEstimateNotReplacedByExpense() {
  return sql`not exists (select 1 from ${invoices} i
    join ${operatingExpenses} e on e.invoice_id = i.id and e.company_id = i.company_id
      and e.branch_id = i.branch_id and e.payee_id = i.payee_id and e.amount = i.total
    where i.company_id = ${recurringPayables.companyId} and i.destination = 'OPERATING_EXPENSE'
      and i.recurring_contract_id = ${recurringPayables.contractId}
      and (coalesce(${recurringContracts.payeeId}, ${suppliers.payeeId}) is null
        or i.payee_id = coalesce(${recurringContracts.payeeId}, ${suppliers.payeeId}))
      and (${recurringPayables.branchId} is null or i.branch_id = ${recurringPayables.branchId})
      and length(${recurringPayables.periodKey}) in (7, 10)
      and left(i.fecha, length(${recurringPayables.periodKey})) = ${recurringPayables.periodKey})`;
}
