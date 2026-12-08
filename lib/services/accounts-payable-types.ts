// Contrato de Cuentas por Pagar (M15 → M16).
//
// Igual que `pnl-types.ts` y `financial-kpi-types.ts`, este módulo NO tiene
// dependencias de runtime: lo comparten el servicio (servidor) y la pantalla
// (cliente) sin arrastrar Drizzle al bundle del navegador.
import type { InvoiceDestination } from "@/lib/db/schema";

/** De dónde nace la obligación. */
export type PayableSource =
  /** CFDI recibido de un proveedor de compras de inventario. */
  | "INVOICE"
  /** Gasto operativo ya autorizado y todavía sin pagar (renta, servicios...). */
  | "OPERATING_EXPENSE"
  /** Orden de servicio con CFDI (`destination = 'SERVICE_ORDER'`). */
  | "SERVICE_ORDER"
  /** Obligación recurrente estimada sin CFDI todavía (renta venció el 1°,
   *  factura llega el 15). Entre medias la CxP no mentía tanto: el aging la
   *  muestra, pero no viaja en corridas — el desembolso sale con CFDI. */
  | "RECURRING_ESTIMATE";

/**
 * Tramo de antigüedad relativo a hoy.
 *
 * `OVERDUE` va primero a propósito: es el único que ya causó daño.
 */
export type AgingBucket = "OVERDUE" | "DUE_7" | "DUE_15" | "DUE_30" | "DUE_LATER" | "NO_DUE_DATE";

export const AGING_BUCKET_ORDER: AgingBucket[] = [
  "OVERDUE",
  "DUE_7",
  "DUE_15",
  "DUE_30",
  "DUE_LATER",
  "NO_DUE_DATE",
];

export const AGING_BUCKET_LABELS: Record<AgingBucket, string> = {
  OVERDUE: "Vencido",
  DUE_7: "Vence en 7 días",
  DUE_15: "Vence en 8-15 días",
  DUE_30: "Vence en 16-30 días",
  DUE_LATER: "Vence en más de 30 días",
  NO_DUE_DATE: "Sin fecha de vencimiento",
};

export interface PayableItem {
  id: string;
  source: PayableSource;
  /** ID del CFDI subyacente (`id` para INVOICE, `invoices.id` para SERVICE_ORDER). */
  invoiceId?: string | null;
  /** Fecha de emisión `YYYY-MM-DD` del CFDI, útil como cota mínima al reprogramar vencimiento. */
  emissionDate?: string | null;
  /** Destino fiscal; UNCLASSIFIED conserva elegibilidad histórica hasta su revisión. */
  invoiceDestination?: InvoiceDestination;
  /** Folio del CFDI o descripción del gasto. */
  reference: string;
  /** Folio documental auditable (CFDI serie-folio o GO-SUC-AÑO-0001). */
  folio?: string | null;
  counterparty: string;
  supplierId: string | null;
  /** Contraparte (payee) del gasto operativo. `null` en facturas y gastos casuales. */
  payeeId: string | null;
  branchId: string | null;
  branchName: string | null;
  amountCents: number;
  /** `null` cuando la factura no tiene fecha parseable o el gasto no la declaró. */
  dueDate: string | null;
  /** Días de atraso (positivo) o que faltan (negativo). `null` sin vencimiento. */
  daysUntilDue: number | null;
  bucket: AgingBucket;
  /** Conciliación contra OC y recepción. Solo aplica a facturas. */
  matchStatus: string | null;
  hasDiscrepancy: boolean;
  /** Estado de verificación de la cuenta bancaria CLABE de la contraparte */
  bankAccountStatus?: "VERIFIED" | "MISSING" | "UNVERIFIED";
  /** Si la partida puede incluirse en una corrida de pago (cuenta verificada y sin bloqueo de conciliación) */
  canPay?: boolean;
  /** Motivo por el cual no puede programarse para pago */
  blockedReason?: string | null;
}

export interface BucketTotal {
  bucket: AgingBucket;
  cents: number;
  count: number;
}

export interface CounterpartyTotal {
  supplierId: string | null;
  /** Contraparte (payee) del gasto operativo. `null` cuando se agrupa por categoría o proveedor. */
  payeeId: string | null;
  name: string;
  totalCents: number;
  overdueCents: number;
  count: number;
}

/** Cota por omisión del detalle de partidas. Ver A19. */
export const PAYABLES_ITEMS_LIMIT = 200;

export interface AccountsPayableResult {
  /** Acotado a `itemsLimit`. Los agregados se calculan **antes** del corte. */
  items: PayableItem[];
  /**
   * A19 — Cuántas partidas existen en el alcance, no cuántas vinieron.
   *
   * La pantalla pintaba `data.items` entero y titulaba con `items.length`. Al
   * acotar, ese número pasaría a describir la página en vez de la deuda, y
   * "37 partidas" bajo un total de la cadena es una afirmación falsa sobre el
   * dinero. Los tres números del encabezado siguen saliendo del total.
   */
  itemsTotal: number;
  totalCents: number;
  overdueCents: number;
  overdueCount: number;
  /** Deuda documentada; excluye estimados recurrentes. */
  confirmedCents: number;
  confirmedOverdueCents: number;
  estimatedCents: number;
  /** Lo que vence dentro de los próximos 7 días, sin contar lo ya vencido. */
  dueThisWeekCents: number;
  buckets: BucketTotal[];
  byCounterparty: CounterpartyTotal[];
  /**
   * Facturas sin `dueDate` utilizable. Se cuentan aparte porque no son un
   * problema de tesorería sino de captura, y esconderlas en "sin vencimiento"
   * haría que nadie las arreglara.
   */
  missingDueDateCount: number;
}

/** Clasifica por días restantes. Negativo = ya venció. */
export function bucketFor(daysUntilDue: number | null): AgingBucket {
  if (daysUntilDue === null) return "NO_DUE_DATE";
  if (daysUntilDue < 0) return "OVERDUE";
  if (daysUntilDue <= 7) return "DUE_7";
  if (daysUntilDue <= 15) return "DUE_15";
  if (daysUntilDue <= 30) return "DUE_30";
  return "DUE_LATER";
}
