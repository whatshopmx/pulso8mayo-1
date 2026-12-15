export interface JournalRow {
  id:string; number:number|null; status:"DRAFT"|"POSTED"; description:string; accountingDate:string;
  branchId:string|null; legalEntityId?:string|null; isIntercompanyElimination?:boolean;
  sourceType?:string|null; version:number; reversalOfId:string|null; replacementOfId:string|null;
}
export interface JournalDetail extends JournalRow {
  businessDate:string|null; sourceType:string|null; sourceId:string|null;
  createdBy:string; createdByName?:string|null; createdAt:string; postedBy:string|null; postedByName?:string|null; postedAt:string|null; postingReason:string|null;
  reverseBlockReason?:string|null;
  lines:{ accountId:string; accountCode:string; accountName:string; costCenterId:string|null;
    debitCents:number; creditCents:number; memo:string|null }[];
  totals:{debitCents:number;creditCents:number;balanced:boolean};
  related:(Pick<JournalRow,"id"|"number"|"status"|"description"|"accountingDate"|"reversalOfId"|"replacementOfId"> & {
    postingReason:string|null;postedBy:string|null;postedAt:string|null;
  })[];
}
export interface JournalList {
  items:JournalRow[];page:number;pageSize:number;hasMore:boolean;totalCount?:number;
  capabilities:{create:boolean;update:boolean;delete?:boolean;publish:boolean;reverse:boolean};
}
export type AccountCashFlowRole = "CASH" | "OPERATING" | "INVESTING" | "FINANCING" | "NONE";
export interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  active: boolean;
  postable: boolean;
  satGroupCode?: string | null;
  cashFlowRole?: AccountCashFlowRole | null;
}
export function ledgerDecimal(cents:number) {
  const value=BigInt(cents),hundred=BigInt(100);
  return `${value/hundred}.${(value%hundred).toString().padStart(2,"0")}`;
}
export function ledgerMoney(cents:number) {
  if(!Number.isSafeInteger(cents))return "Fuera de rango";
  const value=BigInt(cents),hundred=BigInt(100),fraction=(value<0?-value:value)%hundred;
  return new Intl.NumberFormat("es-MX",{style:"currency",currency:"MXN"})
    .formatToParts(value/hundred===BigInt(0)&&cents<0?-0:value/hundred)
    .map(part=>part.type==="fraction"?fraction.toString().padStart(2,"0"):part.value).join("");
}
export const ledgerToday=(now:Date=new Date())=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Mexico_City",year:"numeric",month:"2-digit",day:"2-digit"}).format(now);
export function accountingSourceMeta(sourceType: string | null | undefined, sourceId?: string | null): { label: string; href: string | null } {
  if (!sourceType) return { label: "Captura manual", href: null };
  switch (sourceType) {
    case "OPENING": return { label: "Apertura contable", href: "/dashboard/finance/settings/accounting#preparation-opening" };
    case "OPERATING_EXPENSE": return { label: "Gasto operativo", href: "/dashboard/finance/expenses" };
    case "EXPENSE_PAYMENT": return { label: "Pago de gasto operativo", href: "/dashboard/finance/treasury" };
    case "DAILY_SALES_CUT": return { label: "Corte diario de ventas", href: "/dashboard/sales" };
    case "SALES_REFUND": return { label: "Devolución de venta", href: "/dashboard/sales" };
    case "GATEWAY_SETTLEMENT": return { label: "Liquidación TPV / Plataforma", href: "/dashboard/finance/cash-flow/reconciliation" };
    case "RECEIVING_REPORT": return { label: "Recepción de compra", href: "/dashboard/inventory/receiving" };
    case "PURCHASE_INVOICE": return { label: "Factura de proveedor (CxP)", href: "/dashboard/finance/payables" };
    case "PURCHASE_CREDIT": return { label: "Nota de crédito de compra", href: "/dashboard/finance/payables" };
    case "INVOICE_PAYMENT": return { label: "Pago de factura proveedor", href: "/dashboard/finance/treasury" };
    case "SERVICE_ORDER": return { label: "Orden de servicio", href: sourceId ? `/dashboard/equipment/compliance/service-orders/${sourceId}` : "/dashboard/equipment/compliance/service-orders" };
    case "SERVICE_ORDER_PAYMENT": return { label: "Pago de orden de servicio", href: "/dashboard/finance/treasury" };
    case "PAYROLL_PAYSLIP": return { label: "Recibo de nómina", href: "/dashboard/labor/payroll" };
    case "PAYROLL_PAYMENT": return { label: "Dispersión de nómina", href: "/dashboard/finance/treasury" };
    case "EMPLOYER_TAX_PROVISION": return { label: "Provisión carga patronal (SUA/ISN)", href: "/dashboard/finance/results/accounting" };
    case "EMPLOYER_TAX_PAYMENT": return { label: "Pago carga patronal (SUA/ISN)", href: "/dashboard/finance/results/accounting" };
    case "FIXED_ASSET_DEPRECIATION": return { label: "Depreciación mensual de activos", href: "/dashboard/finance/results/accounting" };
    case "ANNUAL_CLOSE": return { label: "Póliza de cierre anual", href: "/dashboard/finance/results/accounting" };
    case "PETTY_CASH_OUT": return { label: "Egreso de caja chica", href: "/dashboard/finance/petty-cash" };
    case "PETTY_CASH_REPLENISHMENT": return { label: "Reposición de caja chica", href: "/dashboard/finance/petty-cash" };
    case "INVENTORY_MOVEMENT": return { label: "Movimiento de inventario", href: "/dashboard/inventory/movements" };
    default: return { label: sourceType, href: null };
  }
}
export function ledgerCurrentMonthBounds(now:Date=new Date()) {
  const today=ledgerToday(now);
  const year=Number(today.slice(0,4)),month=Number(today.slice(5,7));
  const lastDay=String(new Date(Date.UTC(year,month,0)).getUTCDate()).padStart(2,"0");
  const ym=today.slice(0,7);
  return { fromDate:`${ym}-01`, toDate:`${ym}-${lastDay}` };
}
export async function ledgerRequest<T>(url:string,init?:RequestInit):Promise<T> {
  const response=await fetch(url,{cache:"no-store",...init});
  const body=await response.json();
  if (!response.ok || !body.success) throw new Error(body.error?.message??"No se pudo completar la solicitud. Vuelve a intentarlo.");
  return body.data;
}
