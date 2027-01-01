import { db } from "@/lib/db";
import { setTenantContext, withCompanyContext } from "@/lib/db/tenant-context";
import {
  paymentRuns,
  paymentRunItems,
  paymentApprovals,
  recurringContracts,
  invoices,
  suppliers,
  supplierBankAccounts,
  operatingExpenses,
  payees,
  payeeBankAccounts,
  paymentRunStatusEnum,
  paymentRunItemTypeEnum,
  companyBankAccounts,
  branches,
  payrollRuns,
  payrollPayslips,
  pettyCashFunds,
  employeeProfiles,
  users,
  expensePayments,
  serviceOrders,
  serviceProviders,
} from "@/lib/db/schema";
import { eq, and, inArray, ne, sql, desc, or, ilike } from "drizzle-orm";
import { createHash } from "node:crypto";
import { ApiError } from "@/lib/api/error";
import { DekService } from "@/lib/security/dek";
import { decryptColumnWithDek } from "@/lib/security/column-cipher";
import { getBankAccountsForPayment as getSupplierBankAccountsForPayment } from "@/lib/services/supplier-bank-account-service";
import { getBankAccountsForPayment as getPayeeBankAccountsForPayment } from "@/lib/services/payee-bank-account-service";
import { decryptProfileRecords } from "@/lib/security/employee-cipher";
import {
  decidirLiquidacion,
  motivoExclusionPorLiquidacion,
  motivoNoLiquidable,
  puedeLiquidarCorrida,
  revisarCierreCorrida,
  validarEvidenciaLiquidacion,
  aplicaEspejoDocumento,
} from "./payment-run-settlement";
import {
  filtroDeRol,
  pasoDeDestino,
  requiereDobleFirma,
  evaluarFirmaPago,
  type EstadoCorrida,
} from "@/lib/treasury/disbursement-policy";
import { getTenantOperatingConfig } from "@/lib/services/tenant-config-service";
import {
  claveObligacion,
  puedeAgendar,
  type TipoPartida,
} from "@/lib/treasury/scheduling-policy";
import type { Role } from "@/lib/permissions";
import {
  confirmPaymentIn,
  failPaymentIn,
  insertPaymentIn,
  isAccountingPostingEnabled,
  remainingExpenseCents,
} from "./accounting/expense-adapter";
import { captureInvoicePaymentIn, purchaseLock, remainingInvoiceCentsIn } from "./accounting/purchase-adapter";
import { capturePayrollPaymentIn } from "./accounting/payroll-adapter";
import { capturePettyCashReplenishmentByItemIn } from "./accounting/petty-cash-adapter";
import { captureServiceOrderPaymentIn } from "./accounting/service-order-adapter";
import { payrollNetCents } from "./accounting/payroll-contract";
import { sumCents } from "./accounting/amounts";
import { loadPayrollPaymentSnapshot } from "@/lib/treasury/payroll-payment-source";
import { samePayrollSnapshot, type PayrollPaymentSnapshot } from "@/lib/treasury/payroll-snapshot";
import { serviceInvoiceBlocker, mirrorExpenseInvoicePaid } from "./expense-invoice-evidence";
import { isStandalonePurchaseInvoice } from "./invoice-financial-source";
import { draftFolio, nextFolio, parseFolio } from "./folio-generator";
import {
  linkPaymentRequestToRunInTx,
  syncPaymentRequestSettlementInTx,
} from "./payment-request-service";

function payrollNetTotal(receipts: Parameters<typeof payrollNetCents>[0][]) {
  try { return sumCents(receipts.map(payrollNetCents)); }
  catch { throw ApiError.badRequest("La nómina tiene percepciones o deducciones inválidas; revisa los importes documentados antes de programar o dispersar."); }
}

type PaymentRunStatus = typeof paymentRunStatusEnum.enumValues[number];

/**
 * La máquina de estados que el enum `payment_run_status` ya describía y que
 * nadie validaba.
 *
 * Una corrida de pago es una cadena de firmas: se prepara, se manda a
 * autorizar, un segundo par de ojos la aprueba, se dispersa y se cierra. Sin
 * esta tabla el enum es sólo una etiqueta, y el salto `DRAFT → COMPLETED`
 * cerraba la corrida y marcaba sus facturas como pagadas sin que nadie firmara
 * —porque la regla de doble firma sólo corre al entrar a `APPROVED`.
 *
 * `CANCELLED` se admite desde cualquier estado abierto: abandonar una corrida
 * que ya no se va a pagar no requiere autorización adicional. Lo que no se
 * admite es volver de `CANCELLED` o de `COMPLETED`: los dos son terminales, y
 * reabrir una corrida cerrada es la forma de pagar dos veces.
 *
 * `PROCESSING → APPROVED` tampoco existe a propósito: una vez enviada la
 * dispersión al banco, retroceder al estado que autoriza enviarla permitiría
 * dispersar dos veces la misma corrida.
 */
const TRANSICIONES_CORRIDA: Record<PaymentRunStatus, PaymentRunStatus[]> = {
  DRAFT: ["PENDING_APPROVAL", "CANCELLED"],
  PENDING_APPROVAL: ["APPROVED", "CANCELLED"],
  APPROVED: ["PROCESSING", "CANCELLED"],
  PROCESSING: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

/** Etiquetas en español para el mensaje de error; el enum está en inglés. */
const ETIQUETA_ESTADO: Record<PaymentRunStatus, string> = {
  DRAFT: "Borrador",
  PENDING_APPROVAL: "Pendiente de autorización",
  APPROVED: "Autorizada",
  PROCESSING: "En dispersión",
  COMPLETED: "Pagada",
  CANCELLED: "Cancelada",
};

/**
 * Estados desde los que la corrida ya pasó por la doble firma.
 *
 * Lo consume el layout bancario (A2.2): no se genera archivo de dispersión de
 * una corrida que nadie autorizó.
 */
export const ESTADOS_DISPERSABLES: PaymentRunStatus[] = ["APPROVED", "PROCESSING", "COMPLETED"];

export function assertPaymentRunTransition(
  actual: PaymentRunStatus,
  destino: PaymentRunStatus
): void {
  // Reenviar el mismo estado no es un avance, pero tampoco un error del
  // usuario: dos clics en el mismo botón. Se rechaza con mensaje propio en vez
  // de caer en la lista de permitidos, que lo describiría mal.
  if (actual === destino) {
    throw ApiError.badRequest(
      `La corrida ya está en estado "${ETIQUETA_ESTADO[actual]}".`
    );
  }

  const permitidos = TRANSICIONES_CORRIDA[actual] ?? [];

  if (!permitidos.includes(destino)) {
    const listado = permitidos.length
      ? permitidos.map((e) => `"${ETIQUETA_ESTADO[e]}"`).join(" o ")
      : "ningún otro estado: es un estado final";

    throw ApiError.badRequest(
      `Transición no permitida: una corrida en "${ETIQUETA_ESTADO[actual]}" sólo puede pasar a ${listado}.`
    );
  }
}

// ── Layout de dispersión bancaria ────────────────────────────────────────────

/**
 * Formatos de archivo de dispersión que Pulso emite.
 *
 * **Uno solo, a propósito (A2.6).** Aquí había también `BANORTE_TXT` y
 * `BBVA_TXT`, y los tres estaban inventados: sin registro de encabezado ni de
 * cierre, sin clave de banco de 3 dígitos, sin tipo de cuenta, sin RFC del
 * beneficiario y sin fecha de aplicación — nada de lo que el layout real de
 * "Pago a terceros" de Banorte o el de BBVA Net Cash exigen. Tres formatos
 * inventados le cuestan al cliente tres intentos fallidos en el portal del
 * banco; uno honesto le cuesta uno. Los otros dos vuelven cuando exista el
 * manual del banco contra el cual implementarlos.
 */
export type BankLayoutFormat = "SPEI_CSV";

/** Un renglón del archivo: una transferencia, no una partida. */
interface RenglonDispersion {
  /** Clave estable del renglón. En nómina es `partida:empleado`. */
  itemId: string;
  clabe: string;
  bankName: string;
  beneficiario: string;
  amountCents: number;
  concepto: string;
}

export interface PartidaExcluida {
  itemId: string;
  itemType: PaymentRunItemType;
  amountCents: number;
  /** En español y accionable: qué hacer para que deje de estar excluida. */
  motivo: string;
}

export interface BankDisbursementLayout {
  runId: string;
  runTitle: string;
  format: BankLayoutFormat;
  /** Transferencias emitidas en el archivo. */
  recordCount: number;
  /** Partidas de la corrida, para poder contrastar las dos cifras. */
  itemCount: number;
  excludedCount: number;
  excludedAmountCents: number;
  excluded: PartidaExcluida[];
  avisos: string[];
  totalPesos: string;
  runTotalPesos: string;
  content: string;
}

type PaymentRunItemType = typeof paymentRunItemTypeEnum.enumValues[number];

/**
 * Por qué un tipo de partida no viaja en un archivo SPEI.
 *
 * No es una lista de "todavía no": son tipos que **no se pagan por
 * transferencia a una contraparte**, y el archivo lo dice en vez de
 * descartarlos en silencio, que es lo que hacía antes de A2.4.
 */
const MOTIVO_NO_DISPERSABLE: Partial<Record<PaymentRunItemType, string>> = {
  TAXES:
    "Los impuestos se pagan por línea de captura al SAT/IMSS, no por SPEI a una contraparte. Págala en el portal de la autoridad y marca la partida aparte.",
  PETTY_CASH_REIMBURSEMENT:
    "La reposición de caja chica entra como efectivo al fondo de la sucursal; el esquema no guarda una cuenta bancaria de sucursal a la cual transferir, así que no hay CLABE destino que emitir.",
  OTHER:
    "El tipo OTHER no tiene contraparte que verificar y no se admite en una corrida de pago. Reclasifica la partida al tipo del documento.",
};

/** Un campo de CSV, con las comillas dobladas como manda el RFC 4180. */
function csv(valor: string): string {
  return `"${String(valor ?? "").replace(/"/g, '""')}"`;
}

/**
 * Deja un texto en la forma que un portal bancario acepta: sin acentos, sin
 * separadores de campo, en mayúsculas y acotado.
 *
 * Los formatos con pipe no tienen escape posible, así que el `|` se sustituye
 * en vez de escaparse: es la única forma de que un nombre con pipe no parta el
 * registro.
 */
function sanearTexto(valor: string, maxLargo: number): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[|\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase()
    .slice(0, maxLargo);
}

/** ¿Son 18 dígitos? Lo mínimo para no mandar basura al portal del banco. */
function esClabe(valor: string | null | undefined): boolean {
  return typeof valor === "string" && /^\d{18}$/.test(valor.trim());
}

/**
 * Referencia numérica de 7 dígitos por renglón, determinista y única.
 *
 * Antes era `String(Date.now()).slice(-7)`: **la misma para toda la corrida y
 * distinta en cada descarga**. Sin una referencia estable no hay con qué
 * conciliar el depósito cuando el proveedor llama a preguntar, y dos descargas
 * del mismo archivo producían dos juegos de referencias para los mismos pagos.
 *
 * Se deriva del id del renglón. Siete dígitos es el máximo que admite la
 * referencia numérica de SPEI, así que las colisiones son posibles aunque
 * improbables; se resuelven sumando 1 en orden estable, que mantiene la
 * determinación.
 */
function asignarReferencias(itemIds: string[]): Map<string, string> {
  const usadas = new Set<string>();
  const salida = new Map<string, string>();

  for (const id of itemIds) {
    const hash = createHash("sha1").update(id).digest("hex").slice(0, 12);
    let n = parseInt(hash, 16) % 10_000_000;
    let ref = String(n).padStart(7, "0");
    while (usadas.has(ref)) {
      n = (n + 1) % 10_000_000;
      ref = String(n).padStart(7, "0");
    }
    usadas.add(ref);
    salida.set(id, ref);
  }

  return salida;
}

/**
 * Tipo de una transacción de Drizzle, derivado del propio cliente: escribir
 * `any` aquí perdería el chequeo justo en las dos escrituras que tienen que ser
 * atómicas (marcar la partida y saldar su documento).
 */
type Transaccion = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Revalida el origen sin cambiar cuentas, clasificación ni aplicaciones previas. */
async function assertPaymentSources(
  tx: Transaccion,
  companyId: string,
  items: Array<{ itemType: string; referenceId: string }>,
  allowPaid = false,
) {
  if (items.some(i => i.itemType === "INVOICE" || i.itemType === "OPERATING_EXPENSE" || i.itemType === "SERVICE_ORDER")) {
    await setTenantContext(tx, { companyId });
  }
  const invoiceIds = [...new Set(items.filter(i => i.itemType === "INVOICE").map(i => i.referenceId))];
  if (invoiceIds.length) {
    await purchaseLock(tx, companyId);
    // El mismo cerrojo que usa la asociación impide cambiar el destino entre
    // esta lectura y la escritura del pago (READ COMMITTED).
    const documents = await tx.select().from(invoices).where(and(
      eq(invoices.companyId, companyId), inArray(invoices.id, invoiceIds),
    )).orderBy(invoices.id).for("update");
    if (documents.length !== invoiceIds.length) throw ApiError.notFound("Factura no encontrada");
    const linked = await tx.select({ invoiceId: operatingExpenses.invoiceId }).from(operatingExpenses).where(and(
      eq(operatingExpenses.companyId, companyId), inArray(operatingExpenses.invoiceId, invoiceIds),
    ));
    if (documents.some(invoice => invoice.destination === "OPERATING_EXPENSE") || linked.length) {
      throw ApiError.conflict("Esta factura respalda un gasto operativo o tiene ese destino. Revisa la partida y programa el gasto aprobado para evitar un pago duplicado.");
    }
    if (documents.some(invoice => invoice.destination === "SERVICE_ORDER" || Boolean(invoice.serviceOrderId))) {
      throw ApiError.conflict("Esta factura pertenece a una orden de servicio. Programa la orden de servicio en su pestaña para evitar cruces con compras de inventario.");
    }
    if (documents.some(invoice => (invoice.paymentStatus !== "PENDING" && !(allowPaid && invoice.paymentStatus === "PAID"))
      || invoice.satStatus === "CANCELADO")) {
      throw ApiError.conflict("La factura está pagada o cancelada. Revisa la partida antes de continuar.");
    }
  }
  for (const item of items.filter(i => i.itemType === "SERVICE_ORDER")) {
    const [order] = await tx.select().from(serviceOrders).where(and(
      eq(serviceOrders.companyId, companyId), eq(serviceOrders.id, item.referenceId),
    )).for("update").limit(1);
    if (!order) throw ApiError.notFound("Orden de servicio no encontrada");
    if (order.status !== "CLOSED") {
      throw ApiError.conflict(
        `La orden de servicio ${order.folio} está en estado "${order.status}"; solo una orden CLOSED (con conformidad firmada) puede pagarse.`,
      );
    }
    const [soInvoice] = await tx.select().from(invoices).where(and(
      eq(invoices.companyId, companyId),
      eq(invoices.serviceOrderId, order.id),
      eq(invoices.destination, "SERVICE_ORDER"),
    )).for("update").limit(1);
    if (!soInvoice) {
      throw ApiError.conflict(
        `La orden de servicio ${order.folio} no tiene un CFDI clasificado como SERVICE_ORDER.`,
      );
    }
    if (soInvoice.currency !== "MXN") {
      throw ApiError.conflict("El CFDI de la orden de servicio debe estar en MXN.");
    }
    if ((soInvoice.paymentStatus !== "PENDING" && !(allowPaid && soInvoice.paymentStatus === "PAID"))
      || soInvoice.satStatus === "CANCELADO") {
      throw ApiError.conflict("La factura de la orden de servicio está pagada o cancelada.");
    }
    const [linkedExpense] = await tx.select({ id: operatingExpenses.id }).from(operatingExpenses).where(and(
      eq(operatingExpenses.companyId, companyId), eq(operatingExpenses.invoiceId, soInvoice.id),
    )).limit(1);
    if (linkedExpense) {
      throw ApiError.conflict("La factura de esta orden de servicio respalda un gasto operativo; requiere revisión para evitar doble pago.");
    }
  }
  for (const item of items.filter(i => i.itemType === "OPERATING_EXPENSE")) {
    const [expense] = await tx.select().from(operatingExpenses).where(and(
      eq(operatingExpenses.companyId, companyId), eq(operatingExpenses.id, item.referenceId),
    )).for("update").limit(1);
    if (!expense) throw ApiError.notFound("Gasto operativo no encontrado");
    if (expense.invoiceId) {
      await tx.select({ id: invoices.id }).from(invoices).where(and(
        eq(invoices.companyId, companyId), eq(invoices.id, expense.invoiceId),
      )).for("update");
    }
    const blocker = await serviceInvoiceBlocker(tx, companyId, expense);
    if (blocker) throw ApiError.conflict(blocker);
    if (expense.status !== "APPROVED" && !(allowPaid && expense.status === "PAID")) {
      throw ApiError.conflict("El gasto ya no está aprobado para pago. Revisa la partida antes de continuar.");
    }
  }
}

/**
 * Marca como pagados los documentos de origen de las partidas indicadas.
 *
 * Sólo facturas y gastos operativos (`aplicaEspejoDocumento`): son los dos
 * orígenes cuya deuda se salda con la transferencia. La nómina, los impuestos y
 * la caja chica no se marcan aquí a propósito — su ciclo de cierre es otro y el
 * sistema no debe afirmar un pago que no puede verificar.
 *
 * Es idempotente por construcción: escribirlo dos veces sobre el mismo
 * documento deja el mismo resultado, que es lo que permite llamarlo tanto al
 * confirmar cada partida como al cerrar la corrida.
 */
async function saldarDocumentosDePartidas(
  tx: Transaccion,
  partidas: Array<{ id: string; itemType: string; referenceId: string; amountCents: number; settledAt: Date | null }>,
  userId: string,
  companyId: string
): Promise<void> {
  // También cubre confirmaciones antiguas al cerrar una corrida. Los espejos
  // ya pagados son válidos aquí; nunca habilitan un segundo pago.
  await assertPaymentSources(tx, companyId, partidas, true);
  const facturaIds = partidas
    .filter((p) => p.itemType === "INVOICE")
    .map((p) => p.referenceId);

  if (facturaIds.length > 0) {
    if (isAccountingPostingEnabled()) {
      await setTenantContext(tx, { companyId, actorId: userId });
      for (const item of partidas.filter(item => item.itemType === "INVOICE")) {
        await captureInvoicePaymentIn(tx, companyId, userId, item.id);
      }
    } else {
      await tx.update(invoices).set({ paymentStatus: "PAID", paidAt: new Date(), paidBy: userId })
        .where(and(eq(invoices.companyId, companyId), inArray(invoices.id, facturaIds)));
    }
  }

  if (isAccountingPostingEnabled()) {
    const nominas = partidas.filter((p) => p.itemType === "PAYROLL");
    if (nominas.length > 0) {
      await setTenantContext(tx, { companyId, actorId: userId });
      for (const item of nominas) {
        await capturePayrollPaymentIn(tx, companyId, userId, item.id);
      }
    }

    const reposiciones = partidas.filter((p) => p.itemType === "PETTY_CASH_REIMBURSEMENT");
    if (reposiciones.length > 0) {
      await setTenantContext(tx, { companyId, actorId: userId });
      for (const item of reposiciones) {
        await capturePettyCashReplenishmentByItemIn(tx, companyId, userId, item.id);
      }
    }
  }

  const serviceOrderItems = partidas.filter((p) => p.itemType === "SERVICE_ORDER");
  const serviceOrderIds = serviceOrderItems.map((p) => p.referenceId);

  if (serviceOrderIds.length > 0) {
    if (isAccountingPostingEnabled()) {
      await setTenantContext(tx, { companyId, actorId: userId });
      for (const item of serviceOrderItems) {
        await captureServiceOrderPaymentIn(tx, companyId, userId, item.id);
      }
    } else {
      await tx
        .update(invoices)
        .set({ paymentStatus: "PAID", paidAt: new Date(), paidBy: userId, updatedAt: new Date() })
        .where(
          and(
            eq(invoices.companyId, companyId),
            eq(invoices.destination, "SERVICE_ORDER"),
            inArray(invoices.serviceOrderId, serviceOrderIds),
          ),
        );
    }
  }

  const gastos = partidas.filter((p) => p.itemType === "OPERATING_EXPENSE");
  if (gastos.length === 0) return;

  // FC-09: con contabilización habilitada, el gasto no se espeja PAID en bloque.
  // Cada partida confirmada crea/confirma su abono; el gasto se salda solo
  // cuando la suma confirmada alcanza el importe. Sin la bandera, se conserva
  // exactamente el comportamiento anterior.
  if (!isAccountingPostingEnabled()) {
    await tx
      .update(operatingExpenses)
      .set({ status: "PAID", paidAt: new Date(), paidBy: userId })
      .where(and(eq(operatingExpenses.companyId, companyId), inArray(operatingExpenses.id, gastos.map((p) => p.referenceId))));
    await mirrorExpenseInvoicePaid(tx, companyId, userId, gastos.map(p => p.referenceId));
    return;
  }

  await setTenantContext(tx, { companyId, actorId: userId });
  for (const partida of gastos) {
    const [application] = await tx.select().from(expensePayments).where(and(
      eq(expensePayments.companyId, companyId),
      eq(expensePayments.paymentRunItemId, partida.id),
    )).limit(1);
    const paidAt = (partida.settledAt ?? new Date()).toISOString().slice(0, 10);

    if (!application) {
      // Partida confirmada antes de FC-09 o sin aplicación previa: se registra
      // el abono completo del renglón y se confirma con la fecha de liquidación.
      const created = await insertPaymentIn(tx, companyId, userId, {
        expenseId: partida.referenceId,
        amountCents: partida.amountCents,
        paidAt,
        source: "TREASURY",
        paymentRunItemId: partida.id,
      });
      await confirmPaymentIn(tx, companyId, userId, { paymentId: created.payment.id, paidAt });
      continue;
    }
    if (application.status === "PENDING") {
      await confirmPaymentIn(tx, companyId, userId, { paymentId: application.id, paidAt });
    } else if (application.status === "FAILED") {
      throw ApiError.conflict(
        "La aplicación del gasto está rechazada y conserva ese historial. Registra una nueva partida de pago antes de confirmar otra salida."
      );
    }
  }
}

/** Bloquea el documento hasta confirmar el alta; la segunda alta lee la primera. */
async function estadoDeObligacion(
  tx: Transaccion,
  companyId: string,
  itemType: PaymentRunItemType,
  referenceId: string,
): Promise<string | null> {
  if (itemType === "INVOICE") {
    // Mismo orden que el adaptador contable: empresa de compras → factura.
    await purchaseLock(tx, companyId);
    const [documento] = await tx.select({ status: invoices.paymentStatus }).from(invoices)
      .where(and(eq(invoices.id, referenceId), eq(invoices.companyId, companyId))).for("update");
    if (!documento) throw ApiError.notFound("Factura no encontrada");
    return documento.status;
  }
  if (itemType === "OPERATING_EXPENSE") {
    const [documento] = await tx.select({ status: operatingExpenses.status }).from(operatingExpenses)
      .where(and(eq(operatingExpenses.id, referenceId), eq(operatingExpenses.companyId, companyId))).for("update");
    if (!documento) throw ApiError.notFound("Gasto operativo no encontrado");
    return documento.status;
  }
  if (itemType === "SERVICE_ORDER") {
    const [order] = await tx.select({ id: serviceOrders.id, status: serviceOrders.status }).from(serviceOrders)
      .where(and(eq(serviceOrders.id, referenceId), eq(serviceOrders.companyId, companyId))).for("update");
    if (!order) throw ApiError.notFound("Orden de servicio no encontrada");
    if (order.status === "CANCELLED" || order.status === "REJECTED") return "CANCELLED";
    const [inv] = await tx.select({ status: invoices.paymentStatus }).from(invoices)
      .where(and(eq(invoices.companyId, companyId), eq(invoices.serviceOrderId, order.id), eq(invoices.destination, "SERVICE_ORDER")))
      .for("update").limit(1);
    return inv?.status ?? null;
  }
  if (itemType === "PAYROLL") {
    await setTenantContext(tx, { companyId });
    const [documento] = await tx.select({ status: payrollRuns.status }).from(payrollRuns)
      .where(and(eq(payrollRuns.id, referenceId), eq(payrollRuns.companyId, companyId))).for("update");
    if (!documento) throw ApiError.notFound("Corrida de nómina no encontrada");
    return null;
  }
  // Impuestos no tiene fila propia. La clave parametrizada serializa el par
  // empresa/obligación; también cubre reposiciones sin bloquear el fondo completo.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${companyId}:${claveObligacion(itemType, referenceId)}`}, 0))`);
  return null;
}

/**
 * C19 — qué corridas retienen esta obligación y si se puede volver a agendar.
 *
 * La llave es el par (tipo, referencia): dos partidas distintas que apuntan al
 * mismo documento son la misma obligación. Las corridas canceladas no retienen,
 * porque cancelarlas libera lo que contenían —es lo que la propia pantalla
 * promete al cancelar— y a partir de ahí la obligación vuelve a estar
 * disponible.
 */
async function corridasQueRetienen(
  q: Pick<Transaccion, "select">,
  params: {
    companyId: string;
    itemType: TipoPartida;
    referenceId: string;
    paymentRunId: string;
    estadoDocumento: string | null;
  },
): Promise<{ permitido: boolean; motivo?: string }> {
  const items = await q.select({
    paymentRunId: paymentRunItems.paymentRunId,
    title: paymentRuns.title,
    status: paymentRuns.status,
  })
    .from(paymentRunItems)
    .innerJoin(paymentRuns, eq(paymentRunItems.paymentRunId, paymentRuns.id))
    .where(
      and(
        eq(paymentRunItems.itemType, params.itemType),
        eq(paymentRunItems.referenceId, params.referenceId),
        // La búsqueda se acota por empresa: la de otra no puede retener la
        // obligación de esta, ni impedir que se agende.
        eq(paymentRuns.companyId, params.companyId),
      ),
    );

  const yaEnEstaCorrida = items.some((i) => i.paymentRunId === params.paymentRunId);
  const retenidasPor = items
    .filter((i) => i.paymentRunId !== params.paymentRunId)
    .map((i) => ({ id: i.paymentRunId, title: i.title, status: i.status }));

  return puedeAgendar(params.itemType, {
    estadoDocumento: params.estadoDocumento,
    yaEnEstaCorrida,
    retenidasPor,
  });
}

/** Listados y alta usan la misma definición: una corrida cancelada no retiene. */
async function referenciasProgramadas(companyId: string, itemType: PaymentRunItemType, q: Pick<Transaccion, "select"> = db) {
  const items = await q.select({ referenceId: paymentRunItems.referenceId })
    .from(paymentRunItems)
    .innerJoin(paymentRuns, eq(paymentRunItems.paymentRunId, paymentRuns.id))
    .where(and(eq(paymentRuns.companyId, companyId), eq(paymentRunItems.itemType, itemType), ne(paymentRuns.status, "CANCELLED")));
  return new Set(items.map((item) => item.referenceId));
}

/** Resolve only the selected own account; purpose is a UI default, not a restriction. */
async function treasurySourceNumber(companyId: string, bankAccountId: string) {
  const [account] = await db.select({ accountNumber: companyBankAccounts.accountNumber,
    currency: companyBankAccounts.currency }).from(companyBankAccounts).where(and(
    eq(companyBankAccounts.id, bankAccountId), eq(companyBankAccounts.companyId, companyId),
    eq(companyBankAccounts.active, true),
  )).limit(1);
  if (!account) throw ApiError.badRequest("La cuenta de origen no existe en el catálogo de esta empresa o está dada de baja.");
  if (account.currency !== "MXN") throw ApiError.badRequest("La cuenta de origen debe operar en MXN para este layout.");
  const number = decryptColumnWithDek(account.accountNumber, await DekService.getDek(companyId));
  if (!number) throw ApiError.badRequest("La cuenta de origen no tiene número descifrable.");
  return number;
}

export class TreasuryService {
  /**
   * Genera un nuevo borrador de corrida de pago.
   */
  static async createPaymentRun(
    companyId: string, 
    title: string, 
    runDate: Date, 
    userId: string,
    branchId?: string | null,
    /**
     * Cuenta de origen del catálogo propio (`company_bank_accounts`).
     *
     * Con cuenta catálogo el `sourceAccount` queda como el número descifrado —
     * el mismo dato que la columna CUENTA_ORIGEN del layout espera y que el
     * banco reconoce. Sin cuenta sigue siendo texto libre (compatibilidad con
     * corridas ya existentes).
     */
    sourceBankAccountId?: string | null,
    cashSourceId?: string | null
  ) {
    const normalizedBranchId = branchId && branchId !== "ALL" ? branchId : null;
    if (normalizedBranchId) {
      const [branch] = await db
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.id, normalizedBranchId), eq(branches.companyId, companyId)))
        .limit(1);
      if (!branch) {
        throw ApiError.badRequest("La sucursal seleccionada no existe o no pertenece a esta empresa.");
      }
    }

    if (cashSourceId) {
      if (!normalizedBranchId || sourceBankAccountId) throw ApiError.badRequest("Selecciona solo una caja y su sucursal.");
      if (!isAccountingPostingEnabled() || process.env.TREASURY_CASH_DRAFTS !== "1")
        throw ApiError.forbidden("Los borradores en efectivo están desactivados.");
      return withCompanyContext({companyId,branchId:normalizedBranchId,actorId:userId},async tx=>{
        const [draft] = await tx.insert(paymentRuns).values({
          companyId,branchId:normalizedBranchId,title,folio:draftFolio(),runDate,preparedBy:userId,
          status:"DRAFT",cashSourceId,
        }).returning();
        return draft;
      });
    }
    const sourceAccount = sourceBankAccountId ? await treasurySourceNumber(companyId, sourceBankAccountId) : undefined;

    const [run] = await db.insert(paymentRuns)
      .values({
        companyId,
        branchId: normalizedBranchId,
        title,
        folio: draftFolio(),
        runDate,
        preparedBy: userId,
        status: "DRAFT",
        ...(sourceAccount ? { sourceAccount } : {}),
        ...(sourceBankAccountId ? { sourceBankAccountId } : {}),
      })
      .returning();
      
    return run;
  }

  /**
   * Fetch invoices ready to be paid (MATCHED or EXCEPTION_APPROVED, and UNPAID).
   */
  static async getUnpaidMatchedInvoices(companyId: string, branchId?: string | null) {
    const conditions = [
      eq(invoices.companyId, companyId),
      inArray(invoices.matchStatus, ["MATCHED", "EXCEPTION_APPROVED"]),
      isStandalonePurchaseInvoice()!
    ];

    if (branchId && branchId !== "ALL") {
      conditions.push(eq(invoices.branchId, branchId));
    }

    const candidatas = await db.query.invoices.findMany({
      where: and(...conditions),
      orderBy: (inv, { asc }) => [sql`${inv.dueDate} ASC NULLS LAST`, asc(inv.fecha)],
    });
    const programadas = await referenciasProgramadas(companyId, "INVOICE");
    return candidatas.filter((factura) => !programadas.has(factura.id));
  }

  /**
   * Fetch operating expenses ready to be paid in Treasury: `APPROVED` (no
   * `PENDING_APPROVAL` — todavía puede rechazarse — ni `PAID`). Espejo de
   * `getUnpaidMatchedInvoices`; sin `payeeId` igual aparecen aquí porque el
   * gasto casual sí necesita verse para que alguien note que le falta
   * contraparte — `assertCounterpartyPayable` es quien lo rechaza al
   * intentar agregarlo a una corrida.
   */
  static async getUnpaidApprovedExpenses(companyId: string, branchId?: string | null) {
    const conditions = [
      eq(operatingExpenses.companyId, companyId),
      eq(operatingExpenses.status, "APPROVED"),
    ];

    if (branchId && branchId !== "ALL") {
      conditions.push(eq(operatingExpenses.branchId, branchId));
    }

    const candidatas = await db
      .select({
        id: operatingExpenses.id,
        description: operatingExpenses.description,
        category: operatingExpenses.category,
        amount: operatingExpenses.amount,
        branchId: operatingExpenses.branchId,
        branchName: branches.name,
        payeeId: operatingExpenses.payeeId,
        payeeName: payees.name,
        dueDate: operatingExpenses.dueDate,
      })
      .from(operatingExpenses)
      .leftJoin(branches, eq(operatingExpenses.branchId, branches.id))
      .leftJoin(payees, eq(operatingExpenses.payeeId, payees.id))
      .where(and(...conditions))
      .orderBy(sql`${operatingExpenses.dueDate} ASC NULLS LAST`);
    const programadas = await referenciasProgramadas(companyId, "OPERATING_EXPENSE");
    return candidatas.filter((gasto) => !programadas.has(gasto.id));
  }

  /**
   * Órdenes de servicio cerradas (`CLOSED`) con CFDI (`destination = 'SERVICE_ORDER'`)
   * pendiente de pago y aún no programadas en otra corrida activa.
   */
  static async getUnpaidServiceOrders(companyId: string, branchId?: string | null) {
    const conditions = [
      eq(serviceOrders.companyId, companyId),
      eq(serviceOrders.status, "CLOSED"),
      eq(invoices.companyId, companyId),
      eq(invoices.destination, "SERVICE_ORDER"),
      eq(invoices.paymentStatus, "PENDING"),
      sql`coalesce(${invoices.satStatus}, '') <> 'CANCELADO'`,
    ];

    if (branchId && branchId !== "ALL") {
      conditions.push(eq(serviceOrders.branchId, branchId));
    }

    const candidatas = await db
      .select({
        id: serviceOrders.id,
        folio: serviceOrders.folio,
        type: serviceOrders.type,
        scope: serviceOrders.scope,
        branchId: serviceOrders.branchId,
        branchName: branches.name,
        invoiceId: invoices.id,
        invoiceFolio: invoices.folio,
        invoiceSerie: invoices.serie,
        invoiceUuid: invoices.uuid,
        totalCents: invoices.total,
        dueDate: invoices.dueDate,
        payeeId: sql<string | null>`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId})`,
        payeeName: payees.name,
        nombreEmisor: invoices.nombreEmisor,
        rfcEmisor: invoices.rfcEmisor,
      })
      .from(serviceOrders)
      .innerJoin(invoices, eq(invoices.serviceOrderId, serviceOrders.id))
      .leftJoin(branches, eq(serviceOrders.branchId, branches.id))
      .leftJoin(serviceProviders, eq(serviceOrders.serviceProviderId, serviceProviders.id))
      .leftJoin(
        payees,
        and(
          sql`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId}) = ${payees.id}`,
          eq(payees.companyId, companyId),
        ),
      )
      .where(and(...conditions))
      .orderBy(sql`${invoices.dueDate} ASC NULLS LAST`, desc(serviceOrders.createdAt));

    const programadas = await referenciasProgramadas(companyId, "SERVICE_ORDER");
    return candidatas.filter((os) => !programadas.has(os.id));
  }

  /**
   * Fetch payroll runs ready to be paid in Treasury.
   */
  static async getUnpaidPayrollRuns(companyId: string, branchId?: string | null) {
    return withCompanyContext({ companyId }, async (tx) => {
      const runs = await tx.query.payrollRuns.findMany({
        where: eq(payrollRuns.companyId, companyId),
        orderBy: (pr, { desc }) => [desc(pr.createdAt)],
      });

      const completedRuns = runs.filter(run => run.status === "COMPLETED");
      if (completedRuns.length === 0) return [];

      const runIds = completedRuns.map(r => r.id);

      const attachedIds = await referenciasProgramadas(companyId, "PAYROLL", tx);

      const payslips = await tx.query.payrollPayslips.findMany({
        where: inArray(payrollPayslips.runId, runIds),
        columns: { runId: true, totalPercepcionesCents: true, totalDeduccionesCents: true }
      });

      const payrollTotals = new Map<string, number>();
      payslips.forEach(ps => {
        payrollTotals.set(ps.runId, sumCents([payrollTotals.get(ps.runId) ?? 0, payrollNetTotal([ps])]));
      });

      return completedRuns
        .filter(r => !attachedIds.has(r.id))
        .map(r => ({
          ...r,
          totalAmountCents: payrollTotals.get(r.id) || 0,
          branchName: "Todas las sucursales (Consolidado)",
        }));
    });
  }

  /**
   * Resuelve la contraparte de una partida de pago y afirma que es cobrable.
   *
   * G1.1 de `tasks/plan-facturas-contrapartes.md`. Antes, la regla "la
   * contraparte tiene CLABE verificada" vivía inline dentro de
   * `if (itemType === 'INVOICE')` y, adentro, dentro de `if (invoice.supplierId)`.
   * Los otros cuatro valores del enum entraban al lote **sin validar nada** —
   * ni siquiera que el `referenceId` existiera o fuera del tenant. Toda la
   * máquina antifraude de la Fase 1 de CLABE se rodeaba cambiando una cadena
   * en el body del POST.
   *
   * El `switch` es exhaustivo a propósito: el `default` asigna a `never`, así
   * que **agregar un valor al enum sin declarar su regla no compila**. Ese es
   * el punto de la función — no cubrir los cinco tipos de hoy, sino que el
   * sexto reviente en build en vez de abrir un hueco callado.
   *
   * Devuelve el monto autoritativo: para los tipos con documento se lee del
   * documento y **se ignora el del body**. Un monto que viene del cliente en
   * un lote de pago es dinero declarado por quien cobra.
   */
  static async assertCounterpartyPayable(input: {
    companyId: string;
    itemType: typeof paymentRunItemTypeEnum.enumValues[number];
    referenceId: string;
    /** Solo se usa en los tipos que no tienen documento con monto propio. */
    amountCents?: number;
    /** FC-13: explicit partial invoice application, bounded by its current balance. */
    invoicePaymentAmountCents?: number;
    notes?: string;
  }, q?: Transaccion, cashBranchId?: string): Promise<{
    amountCents: number;
    counterparty: string;
    /** Cuenta verificada de proveedor, vigente al momento de agregar la partida (A2.1). */
    bankAccountId?: string | null;
    /** Cuenta verificada de payee — mutuamente excluyente con `bankAccountId`: son dos catálogos distintos. */
    payeeBankAccountId?: string | null;
    clabeLast4?: string | null;
    payrollSnapshot?: PayrollPaymentSnapshot;
  }> {
    const { companyId, itemType, referenceId, notes } = input;
    if (itemType === "PAYROLL") {
      if (!q) {
        return withCompanyContext({ companyId }, (tx) => TreasuryService.assertCounterpartyPayable(input, tx));
      }
      // Reutilizar la transacción del alta mantiene lectura y bloqueo en la
      // misma conexión, sin pedir otra conexión al pool durante el alta.
      await setTenantContext(q, { companyId });
    }
    const executor = q ?? db;

    if (itemType === "INVOICE" || itemType === "OPERATING_EXPENSE" || itemType === "SERVICE_ORDER") {
      if (!q) return db.transaction(tx => TreasuryService.assertCounterpartyPayable(input, tx));
      await assertPaymentSources(q, companyId, [input]);
    }

    switch (itemType) {
      // Mercancía: contraparte = proveedor de la factura, con CLABE verificada.
      case "INVOICE": {
        const invoice = await executor.query.invoices.findFirst({
          where: and(eq(invoices.id, referenceId), eq(invoices.companyId, companyId)),
        });

        // Mismo 404 para "no existe" y "es de otra empresa": distinguirlos
        // filtra la existencia de documentos ajenos.
        if (!invoice) throw ApiError.notFound("Factura no encontrada");

        if (invoice.matchStatus === "DISCREPANCY") {
          throw ApiError.badRequest(
            "Factura bloqueada por discrepancia en 3-Way Match sin autorización de excepción"
          );
        }

        if (!invoice.dueDate) {
          throw ApiError.badRequest(
            "La factura no tiene fecha de vencimiento. Captúrala antes de programarla para pago."
          );
        }

        // Antes esto era `if (invoice.supplierId)`: una factura sin proveedor
        // se saltaba la verificación de CLABE entera. No hay a quién
        // transferirle, así que no es pagable.
        if (!invoice.supplierId) {
          throw ApiError.badRequest(
            "La factura no tiene proveedor asignado. Asigna la contraparte antes de programarla para pago."
          );
        }

        const verifiedAccount = await executor.query.supplierBankAccounts.findFirst({
          where: and(
            eq(supplierBankAccounts.supplierId, invoice.supplierId),
            eq(supplierBankAccounts.companyId, companyId),
            eq(supplierBankAccounts.status, "VERIFIED"),
            eq(supplierBankAccounts.active, true)
          ),
        });

        const supplier = await executor.query.suppliers.findFirst({
          where: and(eq(suppliers.id, invoice.supplierId), eq(suppliers.companyId, companyId)),
        });
        if (!supplier) throw ApiError.notFound("Proveedor no encontrado en esta empresa");
        const suppName = supplier.name;

        if (!verifiedAccount) {
          throw ApiError.badRequest(
            `El proveedor "${suppName}" no tiene una cuenta bancaria CLABE verificada. Se requiere validación previa contra fraude.`
          );
        }

        let amountCents = invoice.total;
        if (isAccountingPostingEnabled()) {
          if (!q) return withCompanyContext({ companyId }, tx => TreasuryService.assertCounterpartyPayable(input, tx));
          await setTenantContext(q, { companyId });
          const remaining = await remainingInvoiceCentsIn(q, companyId, invoice.id);
          amountCents = input.invoicePaymentAmountCents ?? remaining;
          if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > remaining) {
            throw ApiError.badRequest("El abono debe ser positivo y no exceder el saldo pendiente de la factura.");
          }
        }
        return {
          amountCents,
          counterparty: suppName,
          // Se devuelve para congelarla en la partida: la corrida se firma
          // contra ESTA cuenta, no contra la que el proveedor tenga el día que
          // alguien genere el archivo.
          bankAccountId: verifiedAccount.id,
          clabeLast4: verifiedAccount.clabeLast4,
        };
      }

      // Nómina: se paga por layout de dispersión contra las CLABEs de los
      // empleados, no contra una cuenta de contraparte. **Se declara** que no
      // requiere contraparte bancaria; no cae por omisión.
      case "PAYROLL": {
        // The PAYROLL entry above always re-enters with a tenant transaction when q is absent.
        const payrollSnapshot = await loadPayrollPaymentSnapshot(q!, companyId, referenceId);
        const totalCents = payrollSnapshot.netCents;

        if (totalCents <= 0) {
          throw ApiError.badRequest(
            "Esta corrida de nómina no tiene neto pendiente de pago; revisa percepciones y deducciones."
          );
        }

        return { amountCents: totalCents, counterparty: "Nómina (dispersión a empleados)", payrollSnapshot };
      }

      // Impuestos: se pagan por línea de captura al SAT/IMSS, no por SPEI a una
      // contraparte. No hay tabla de declaraciones en el repo contra la cual
      // verificar el `referenceId`, así que la nota es obligatoria: es lo único
      // que deja rastro de qué se está pagando.
      case "TAXES": {
        const amountCents = input.amountCents ?? 0;
        if (amountCents <= 0) {
          throw ApiError.badRequest("El monto del pago de impuestos debe ser mayor a cero.");
        }
        if (!notes || notes.trim().length === 0) {
          throw ApiError.badRequest(
            "Un pago de impuestos requiere nota con la línea de captura y el concepto: no hay documento contra el cual verificarlo."
          );
        }
        return { amountCents, counterparty: "Autoridad fiscal (línea de captura)" };
      }

      // Caja chica: la reposición es efectivo que entra al fondo de una
      // sucursal, no una transferencia a un tercero — `petty_cash_transactions`
      // no tiene contraparte y el fondo se identifica por sucursal. Se declara
      // que no requiere CLABE, y el `referenceId` apunta al fondo.
      //
      // El monto se acota al faltante del fondo: se admite una reposición
      // parcial, pero no se puede meter a la sucursal más efectivo del que el
      // fondo está autorizado a tener.
      case "PETTY_CASH_REIMBURSEMENT": {
        const fund = await executor.query.pettyCashFunds.findFirst({
          where: and(
            eq(pettyCashFunds.id, referenceId),
            eq(pettyCashFunds.companyId, companyId)
          ),
        });

        if (!fund) throw ApiError.notFound("Fondo de caja chica no encontrado");
        if (!fund.active) {
          throw ApiError.badRequest("El fondo de caja chica está cerrado; no admite reposición.");
        }

        const faltanteCents = fund.fundAmount - fund.currentBalance;
        if (faltanteCents <= 0) {
          throw ApiError.badRequest(
            "El fondo de caja chica está completo; no requiere reposición."
          );
        }

        const solicitado = input.amountCents ?? faltanteCents;
        if (solicitado <= 0) {
          throw ApiError.badRequest("El monto de la reposición debe ser mayor a cero.");
        }
        if (solicitado > faltanteCents) {
          throw ApiError.badRequest(
            `La reposición excede el faltante del fondo ($${(faltanteCents / 100).toFixed(2)} MXN).`
          );
        }

        return { amountCents: solicitado, counterparty: "Fondo de caja chica de la sucursal" };
      }

      // Gasto operativo autorizado (renta, luz, honorarios...) con payee.
      // Espejo de "INVOICE": la contraparte es el payee del gasto, con CLABE
      // verificada en `payee_bank_accounts`. Un gasto sin `payeeId` (taxi,
      // hielo, plomero) no tiene a quién transferirle — igual que una factura
      // sin `supplierId` — así que se rechaza en vez de colarse como OTHER.
      case "OPERATING_EXPENSE": {
        // FC-09: el saldo pendiente vive en `expense_payments`, con RLS. La
        // lectura sin transacción se envuelve con contexto de empresa en vez de
        // dejar el ajuste pegado a una conexión del pool.
        if (isAccountingPostingEnabled() && !q) {
          return withCompanyContext({ companyId }, (tx) => TreasuryService.assertCounterpartyPayable(input, tx));
        }
        if (isAccountingPostingEnabled() && q) await setTenantContext(q, { companyId });
        const expense = await executor.query.operatingExpenses.findFirst({
          where: and(eq(operatingExpenses.id, referenceId), eq(operatingExpenses.companyId, companyId)),
        });

        if (!expense) throw ApiError.notFound("Gasto operativo no encontrado");

        if (expense.status === "PAID") {
          throw ApiError.badRequest("Este gasto ya está marcado como pagado.");
        }
        if (expense.status !== "APPROVED") {
          throw ApiError.badRequest(
            `El gasto está en estado "${expense.status}"; solo un gasto APPROVED puede programarse para pago.`,
          );
        }

        if (!expense.dueDate) {
          throw ApiError.badRequest(
            "El gasto operativo no tiene fecha de vencimiento. Captúrala antes de programarlo para pago.",
          );
        }

        if (!expense.payeeId) {
          throw ApiError.badRequest(
            "Este gasto no tiene contraparte (payee) asignada. Un gasto casual sin contraparte no tiene a quién transferirle; asígnale una antes de programarlo para pago.",
          );
        }

        if (cashBranchId) {
          if (!q || expense.branchId !== cashBranchId || !isAccountingPostingEnabled())
            throw ApiError.conflict("Se requiere un gasto contabilizado de la misma sucursal.");
          const remaining = await remainingExpenseCents(q, companyId, expense.id);
          const amountCents = input.amountCents ?? remaining;
          if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > remaining)
            throw ApiError.conflict("El importe supera el saldo del gasto o no es válido.");
          return {amountCents, counterparty: expense.description};
        }

        const verifiedAccount = await executor.query.payeeBankAccounts.findFirst({
          where: and(
            eq(payeeBankAccounts.payeeId, expense.payeeId),
            eq(payeeBankAccounts.companyId, companyId),
            eq(payeeBankAccounts.status, "VERIFIED"),
            eq(payeeBankAccounts.active, true),
          ),
        });

        const payee = await executor.query.payees.findFirst({
          where: and(eq(payees.id, expense.payeeId), eq(payees.companyId, companyId)),
        });
        if (!payee) throw ApiError.notFound("Contraparte no encontrada en esta empresa");
        const payeeNameResuelto = payee.name;

        if (!verifiedAccount) {
          throw ApiError.badRequest(
            `La contraparte "${payeeNameResuelto}" no tiene una cuenta bancaria CLABE verificada. Se requiere validación previa contra fraude.`,
          );
        }

        // FC-09: una corrida puede pagar el saldo pendiente, completo o parcial.
        // Sin la bandera se conserva el importe íntegro del documento.
        const remaining = isAccountingPostingEnabled()
          ? await remainingExpenseCents(executor, companyId, expense.id)
          : null;
        if (remaining !== null) {
          if (remaining <= 0) {
            throw ApiError.badRequest("Este gasto no tiene saldo pendiente: sus abonos confirmados ya lo cubren.");
          }
          const requested = input.amountCents ?? remaining;
          if (requested <= 0) {
            throw ApiError.badRequest("El monto del pago debe ser mayor a cero.");
          }
          if (requested > remaining) {
            throw ApiError.badRequest(
              `El pago excede el saldo pendiente del gasto ($${(remaining / 100).toFixed(2)} MXN).`
            );
          }
          return {
            amountCents: requested,
            counterparty: payeeNameResuelto,
            payeeBankAccountId: verifiedAccount.id,
            clabeLast4: verifiedAccount.clabeLast4,
          };
        }

        return {
          amountCents: expense.amount,
          counterparty: payeeNameResuelto,
          payeeBankAccountId: verifiedAccount.id,
          clabeLast4: verifiedAccount.clabeLast4,
        };
      }

      // Orden de servicio cerrada con CFDI (`destination = 'SERVICE_ORDER'`) y
      // contraparte verificada en `payee_bank_accounts`.
      case "SERVICE_ORDER": {
        const [order] = await executor
          .select()
          .from(serviceOrders)
          .where(and(eq(serviceOrders.id, referenceId), eq(serviceOrders.companyId, companyId)))
          .limit(1);

        if (!order) throw ApiError.notFound("Orden de servicio no encontrada");
        if (order.status !== "CLOSED") {
          throw ApiError.badRequest(
            `La orden de servicio ${order.folio} está en estado "${order.status}"; solo una orden cerrada con conformidad firmada puede programarse para pago.`,
          );
        }

        const [invoice] = await executor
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

        if (!invoice) {
          throw ApiError.badRequest(
            `La orden de servicio ${order.folio} no tiene factura CFDI asociada.`,
          );
        }

        if (!invoice.dueDate) {
          throw ApiError.badRequest(
            `La factura de la orden de servicio ${order.folio} no tiene fecha de vencimiento. Captúrala antes de programarla para pago.`,
          );
        }

        let resolvedPayeeId = invoice.payeeId;
        if (!resolvedPayeeId && order.serviceProviderId) {
          const [sp] = await executor
            .select({ payeeId: serviceProviders.payeeId })
            .from(serviceProviders)
            .where(and(eq(serviceProviders.id, order.serviceProviderId), eq(serviceProviders.companyId, companyId)))
            .limit(1);
          resolvedPayeeId = sp?.payeeId ?? null;
        }
        if (!resolvedPayeeId) {
          throw ApiError.badRequest(
            `La orden de servicio ${order.folio} no tiene contraparte (payee) asignada.`,
          );
        }

        const payee = await executor.query.payees.findFirst({
          where: and(eq(payees.id, resolvedPayeeId), eq(payees.companyId, companyId)),
        });
        if (!payee) throw ApiError.notFound("Contraparte no encontrada en esta empresa");

        const verifiedAccount = await executor.query.payeeBankAccounts.findFirst({
          where: and(
            eq(payeeBankAccounts.payeeId, resolvedPayeeId),
            eq(payeeBankAccounts.companyId, companyId),
            eq(payeeBankAccounts.status, "VERIFIED"),
            eq(payeeBankAccounts.active, true),
          ),
        });

        if (!verifiedAccount) {
          throw ApiError.badRequest(
            `La contraparte "${payee.name}" no tiene una cuenta bancaria CLABE verificada. Se requiere validación previa contra fraude.`,
          );
        }

        return {
          amountCents: invoice.total,
          counterparty: payee.name,
          payeeBankAccountId: verifiedAccount.id,
          clabeLast4: verifiedAccount.clabeLast4,
        };
      }

      // Un cajón de sastre en un lote de pago **es** el bypass: monto libre,
      // referencia libre, sin contraparte que verificar. Si aparece un caso de
      // uso real, se le declara su propio tipo con su propia regla.
      case "OTHER": {
        throw ApiError.badRequest(
          "El tipo de partida OTHER no está permitido en una corrida de pago: no tiene contraparte que verificar. Usa el tipo que corresponda al documento."
        );
      }

      default: {
        // Exhaustividad: si el enum crece, esta asignación deja de compilar.
        const tipoSinRegla: never = itemType;
        throw ApiError.badRequest(
          `Tipo de partida sin regla de contraparte declarada: ${String(tipoSinRegla)}`
        );
      }
    }
  }

  /**
   * Agrega una partida a una corrida de pago (Módulo 6.1).
   *
   * `companyId` viene de la sesión, nunca del body: sin él, una factura de otra
   * empresa con su `id` conocido entraba al lote (G1.2).
   */
  static async addItemToRun(input: {
    allowedBranchId?: string | null;
    paymentRunId: string;
    companyId: string;
    itemType: typeof paymentRunItemTypeEnum.enumValues[number];
    referenceId: string;
    /** Ignorado en los tipos con documento; el monto se lee del documento. */
    amountCents?: number;
    invoicePaymentAmountCents?: number;
    notes?: string;
  }) {
    const { paymentRunId, companyId, itemType, referenceId, notes } = input;

    const run = await db.query.paymentRuns.findFirst({
      where: and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId)),
      columns: { id: true, status: true, runDate: true, preparedBy: true, branchId: true, cashSourceId:true },
    });

    if (!run) throw ApiError.notFound("Corrida de pago no encontrada");
    if (run.status !== "DRAFT") {
      throw ApiError.badRequest("Solo puedes agregar ítems a una corrida en estado DRAFT.");
    }

    // La partida y el total de la corrida se escriben juntos: antes eran dos
    // escrituras sueltas y un fallo entre ellas dejaba la corrida cuadrando mal.
    return db.transaction(async (tx) => {
      if (run.cashSourceId) {
        if (!run.branchId || input.allowedBranchId === undefined ||
            (input.allowedBranchId !== null && input.allowedBranchId !== run.branchId) ||
            process.env.TREASURY_CASH_DRAFTS !== "1" || !isAccountingPostingEnabled())
          throw ApiError.forbidden("No puedes agregar partidas de efectivo a esta sucursal.");
        if (itemType !== "OPERATING_EXPENSE") throw ApiError.badRequest("Selecciona un gasto operativo aprobado.");
        await setTenantContext(tx,{companyId,branchId:run.branchId});
      }
      const [corridaActual] = await tx.select({ status: paymentRuns.status }).from(paymentRuns)
        .where(and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId))).for("update");
      if (!corridaActual) throw ApiError.notFound("Corrida de pago no encontrada");
      if (corridaActual.status !== "DRAFT") {
        throw ApiError.badRequest("Solo puedes agregar ítems a una corrida en estado DRAFT.");
      }
      const retenida = await corridasQueRetienen(tx, {
        companyId,
        itemType,
        referenceId,
        paymentRunId,
        estadoDocumento: await estadoDeObligacion(tx, companyId, itemType, referenceId),
      });

      if (!retenida.permitido) {
        throw ApiError.badRequest(retenida.motivo ?? "La obligación ya está programada.");
      }

      const { amountCents, bankAccountId, payeeBankAccountId, clabeLast4, payrollSnapshot } =
        await TreasuryService.assertCounterpartyPayable(input, tx, run.cashSourceId ? run.branchId : undefined);
      if (run.cashSourceId) {
        const balance = await tx.execute(sql`SELECT available FROM tec_available(${run.cashSourceId})
          WHERE available >= ${amountCents} + (SELECT total_amount_cents FROM payment_runs WHERE id=${paymentRunId})`);
        if (!balance.rows.length) throw ApiError.conflict("El total supera el disponible de Caja.");
      }

      // Si la corrida está acotada a una sucursal, no admitir partidas de otra sucursal.
      if (run.branchId && itemType === "INVOICE") {
        const [invBranch] = await tx
          .select({ branchId: invoices.branchId })
          .from(invoices)
          .where(and(eq(invoices.id, referenceId), eq(invoices.companyId, companyId)))
          .limit(1);
        if (invBranch?.branchId && invBranch.branchId !== run.branchId) {
          throw ApiError.badRequest(
            "Esta factura pertenece a otra sucursal y no puede agregarse a esta corrida."
          );
        }
      }
      if (run.branchId && itemType === "OPERATING_EXPENSE") {
        const [expBranch] = await tx
          .select({ branchId: operatingExpenses.branchId })
          .from(operatingExpenses)
          .where(and(eq(operatingExpenses.id, referenceId), eq(operatingExpenses.companyId, companyId)))
          .limit(1);
        if (expBranch?.branchId && expBranch.branchId !== run.branchId) {
          throw ApiError.badRequest(
            "Este gasto operativo pertenece a otra sucursal y no puede agregarse a esta corrida."
          );
        }
      }
      if (run.branchId && itemType === "SERVICE_ORDER") {
        const [soBranch] = await tx
          .select({ branchId: serviceOrders.branchId })
          .from(serviceOrders)
          .where(and(eq(serviceOrders.id, referenceId), eq(serviceOrders.companyId, companyId)))
          .limit(1);
        if (soBranch?.branchId && soBranch.branchId !== run.branchId) {
          throw ApiError.badRequest(
            "Esta orden de servicio pertenece a otra sucursal y no puede agregarse a esta corrida."
          );
        }
      }

      const [item] = await tx
        .insert(paymentRunItems)
        .values({
          paymentRunId,
          itemType,
          referenceId,
          amountCents,
          payrollSnapshot: payrollSnapshot ?? null,
          notes,
          // Congelado de cuenta (A2.1). Los tipos sin contraparte bancaria
          // —nómina, caja chica, impuestos— lo dejan en `null`, que es la
          // verdad y no una omisión. `bankAccountId` y `payeeBankAccountId`
          // son mutuamente excluyentes: proveedor y payee son catálogos
          // distintos y una partida solo tiene contraparte en uno de los dos.
          bankAccountId: bankAccountId ?? null,
          payeeBankAccountId: payeeBankAccountId ?? null,
          clabeLast4Snapshot: clabeLast4 ?? null,
        })
        .returning();

      await tx
        .update(paymentRuns)
        .set({
          totalAmountCents: sql`${paymentRuns.totalAmountCents} + ${amountCents}`,
          updatedAt: new Date(),
        })
        .where(eq(paymentRuns.id, paymentRunId));

      await linkPaymentRequestToRunInTx(tx, {
        companyId,
        itemType,
        referenceId,
        paymentRunId,
      });

      // FC-09: el renglón de tesorería nace como abono PENDING del gasto. No
      // reduce saldo ni contabiliza hasta que se liquide con evidencia.
      if (isAccountingPostingEnabled() && itemType === "OPERATING_EXPENSE") {
        const actorId = run.preparedBy;
        if (!actorId) {
          throw ApiError.badRequest("La corrida no tiene preparador registrado para crear el abono del gasto.");
        }
        await setTenantContext(tx, { companyId, actorId });
        await insertPaymentIn(tx, companyId, actorId, {
          expenseId: referenceId,
          amountCents,
          paidAt: run.runDate.toISOString().slice(0, 10),
          source: "TREASURY",
          paymentRunItemId: item.id,
          ...(run.cashSourceId ? {paymentMethod: "EFECTIVO" as const}:{}),
        });
      }

      return item;
    });
  }

  /**
   * Fetches the details of a specific payment run, joining items.
   *
   * `companyId` es obligatorio (C18): antes la corrida se buscaba por id, se
   * armaba el detalle entero —partidas, facturas, nómina, gastos— y la ruta
   * comparaba la empresa **después** y respondía 403. La respuesta ajena ya se
   * había construido y el 403 confirmaba que el id existía. Ahora la búsqueda
   * lleva la empresa y lo que no es de la sesión se lee como no encontrado.
   */
  static async getPaymentRunDetails(paymentRunId: string, companyId: string) {
    const run = await db.query.paymentRuns.findFirst({
      where: and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId)),
    });

    if (!run) throw ApiError.notFound("Corrida de pago no encontrada");

    let branchName = "Todas las sucursales (Consolidado)";
    if (run.branchId) {
      const b = await db.query.branches.findFirst({
        where: eq(branches.id, run.branchId),
        columns: { name: true }
      });
      if (b) branchName = b.name;
    }

    const items = await db.query.paymentRunItems.findMany({
      where: eq(paymentRunItems.paymentRunId, paymentRunId),
    });

    const enrichedItems = await Promise.all(
      items.map(async (item) => {
        if (item.itemType === 'INVOICE') {
          const inv = await db.query.invoices.findFirst({
            where: eq(invoices.id, item.referenceId),
            columns: { folio: true, uuid: true, rfcEmisor: true, nombreEmisor: true, fecha: true, dueDate: true }
          });
          return { ...item, invoiceDetails: inv || null };
        }
        if (item.itemType === 'PAYROLL') {
          const pr = await withCompanyContext({ companyId }, (tx) => tx.query.payrollRuns.findFirst({
            where: and(eq(payrollRuns.id, item.referenceId), eq(payrollRuns.companyId, companyId)),
            columns: { periodStart: true, periodEnd: true, status: true }
          }));
          return { ...item, payrollDetails: pr || null };
        }
        if (item.itemType === 'OPERATING_EXPENSE') {
          const exp = await db.query.operatingExpenses.findFirst({
            where: eq(operatingExpenses.id, item.referenceId),
            columns: { folio: true, description: true, category: true, status: true, dueDate: true }
          });
          return { ...item, expenseDetails: exp || null };
        }
        if (item.itemType === 'SERVICE_ORDER') {
          const [so] = await db
            .select({
              folio: serviceOrders.folio,
              scope: serviceOrders.scope,
              status: serviceOrders.status,
              invoiceFolio: invoices.folio,
              invoiceUuid: invoices.uuid,
              nombreEmisor: invoices.nombreEmisor,
              dueDate: invoices.dueDate,
              payeeName: payees.name,
            })
            .from(serviceOrders)
            .leftJoin(
              invoices,
              and(eq(invoices.serviceOrderId, serviceOrders.id), eq(invoices.destination, "SERVICE_ORDER")),
            )
            .leftJoin(payees, eq(invoices.payeeId, payees.id))
            .where(and(eq(serviceOrders.id, item.referenceId), eq(serviceOrders.companyId, companyId)))
            .limit(1);
          return { ...item, serviceOrderDetails: so || null };
        }
        return item;
      })
    );

    return { 
      run: { ...run, branchName }, 
      items: enrichedItems 
    };
  }

  /**
   * Create a recurring contract (Gasto Operativo Recurrente)
   */
  /**
   * Alta de un contrato recurrente.
   *
   * Firma por objeto y no posicional (mismo criterio que `addItemToRun`): con
   * las tolerancias eran once parámetros en fila, y `createRecurringContract(a,
   * b, c, d, e, 250000, f, g, 10, 30)` no se puede leer ni revisar.
   *
   * `varianceTolerancePercent` era inalcanzable desde la aplicación: la columna
   * admitía cualquier valor pero esta función no lo recibía, así que TODO
   * contrato quedaba con el 10% por omisión. Para un servicio de monto variable
   * —luz, agua— ese 10% sobre un monto fijo se rebasa cada temporada, y la
   * excepción resultante se vuelve ruido que la gente aprende a ignorar.
   */
  static async createRecurringContract(input: {
    companyId: string;
    branchId: string | null;
    supplierId: string;
    title: string;
    contractType: string;
    baseAmountCents: number;
    startDate: Date;
    userId: string;
    paymentFrequency?: string;
    /** Tolerancia por arriba, en %. Por omisión 10. */
    varianceTolerancePercent?: number;
    /** Tolerancia por abajo, en %. `null`/omitido = no alertar por debajo. */
    varianceToleranceBelowPercent?: number | null;
  }) {
    const arriba = input.varianceTolerancePercent ?? 10;
    const abajo = input.varianceToleranceBelowPercent ?? null;

    // Se validan aquí y no sólo en la ruta: el servicio es la frontera que
    // también cruzan los seeds y cualquier script.
    if (!Number.isInteger(arriba) || arriba < 0 || arriba > 1000) {
      throw new Error("La tolerancia superior debe ser un entero entre 0 y 1000 por ciento.");
    }
    if (abajo !== null && (!Number.isInteger(abajo) || abajo < 0 || abajo > 100)) {
      // El tope de abajo es 100: una desviación del -100% es un recibo en cero,
      // y no hay nada por debajo de eso que un porcentaje pueda describir.
      throw new Error("La tolerancia inferior debe ser un entero entre 0 y 100 por ciento.");
    }

    const [contract] = await db.insert(recurringContracts)
      .values({
        companyId: input.companyId,
        branchId: input.branchId && input.branchId !== "ALL" ? input.branchId : null,
        supplierId: input.supplierId,
        title: input.title,
        contractType: input.contractType,
        baseAmountCents: input.baseAmountCents,
        startDate: input.startDate,
        paymentFrequency: input.paymentFrequency ?? "MONTHLY",
        varianceTolerancePercent: arriba,
        varianceToleranceBelowPercent: abajo,
        createdBy: input.userId,
      })
      .returning();

    return contract;
  }
  
  /**
   * Fetch all payment runs for a company with branch enrichment.
   */
  static async getPaymentRuns(companyId: string) {
    const runs = await db.query.paymentRuns.findMany({
      where: eq(paymentRuns.companyId, companyId),
      orderBy: (paymentRuns, { desc }) => [desc(paymentRuns.runDate)],
    });

    const branchIds = Array.from(
      new Set(runs.map((r) => r.branchId).filter((id): id is string => Boolean(id)))
    );
    const branchMap = new Map<string, string>();
    if (branchIds.length > 0) {
      const branchList = await db.query.branches.findMany({
        where: inArray(branches.id, branchIds),
        columns: { id: true, name: true },
      });
      branchList.forEach((b) => branchMap.set(b.id, b.name));
    }

    return runs.map((r) => ({
      ...r,
      branchName: r.branchId ? branchMap.get(r.branchId) || "Sucursal" : null,
    }));
  }

  /**
   * Consulta paginada de corridas de pago con totales agregados en SQL
   * (sin distorsión por paginación) y separación Activas vs Historial.
   */
  static async getPaymentRunsPaginated(params: {
    companyId: string;
    branchId?: string | null;
    view?: "active" | "history" | "all";
    status?: string | null;
    search?: string | null;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, Math.floor(params.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 20)));
    const view = params.view ?? "all";
    const activeStatuses: PaymentRunStatus[] = ["DRAFT", "PENDING_APPROVAL", "APPROVED", "PROCESSING"];
    const historyStatuses: PaymentRunStatus[] = ["COMPLETED", "CANCELLED"];

    const scopeConditions = [eq(paymentRuns.companyId, params.companyId)];
    if (params.branchId && params.branchId !== "ALL") {
      scopeConditions.push(eq(paymentRuns.branchId, params.branchId));
    }

    const filterConditions = [...scopeConditions];
    if (params.status && params.status !== "ALL") {
      if (params.status === "PENDING_APPROVAL") {
        filterConditions.push(inArray(paymentRuns.status, ["DRAFT", "PENDING_APPROVAL"]));
      } else if (
        paymentRunStatusEnum.enumValues.includes(params.status as PaymentRunStatus)
      ) {
        filterConditions.push(eq(paymentRuns.status, params.status as PaymentRunStatus));
      }
    } else if (view === "active") {
      filterConditions.push(inArray(paymentRuns.status, activeStatuses));
    } else if (view === "history") {
      filterConditions.push(inArray(paymentRuns.status, historyStatuses));
    }

    const q = params.search?.trim();
    if (q) {
      const pattern = `%${q}%`;
      filterConditions.push(
        or(
          ilike(paymentRuns.title, pattern),
          ilike(paymentRuns.folio, pattern),
          ilike(branches.name, pattern),
        )!,
      );
    }

    const [summaryRows, countRows, pageRows] = await Promise.all([
      db
        .select({
          status: paymentRuns.status,
          totalCents: sql<number>`coalesce(sum(${paymentRuns.totalAmountCents}), 0)::int`,
          count: sql<number>`count(*)::int`,
        })
        .from(paymentRuns)
        .where(and(...scopeConditions))
        .groupBy(paymentRuns.status),
      db
        .select({ total: sql<number>`count(*)::int` })
        .from(paymentRuns)
        .leftJoin(branches, eq(paymentRuns.branchId, branches.id))
        .where(and(...filterConditions)),
      db
        .select({
          id: paymentRuns.id,
          companyId: paymentRuns.companyId,
          branchId: paymentRuns.branchId,
          branchName: branches.name,
          title: paymentRuns.title,
          folio: paymentRuns.folio,
          runDate: paymentRuns.runDate,
          status: paymentRuns.status,
          totalAmountCents: paymentRuns.totalAmountCents,
          currency: paymentRuns.currency,
          sourceAccount: paymentRuns.sourceAccount,
          sourceBankAccountId: paymentRuns.sourceBankAccountId,
          cashSourceId: paymentRuns.cashSourceId,
          preparedBy: paymentRuns.preparedBy,
          approvedBy: paymentRuns.approvedBy,
          createdAt: paymentRuns.createdAt,
          updatedAt: paymentRuns.updatedAt,
        })
        .from(paymentRuns)
        .leftJoin(branches, eq(paymentRuns.branchId, branches.id))
        .where(and(...filterConditions))
        .orderBy(desc(paymentRuns.runDate), desc(paymentRuns.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
    ]);

    let openRunsCents = 0;
    let openRunsCount = 0;
    let paidRunsCents = 0;
    let paidRunsCount = 0;
    let pendingApprovalCents = 0;
    let pendingRunsCount = 0;
    let readyForSpeiCount = 0;
    let historyCount = 0;

    for (const row of summaryRows) {
      const amt = Number(row.totalCents ?? 0);
      const cnt = Number(row.count ?? 0);
      if (row.status === "COMPLETED") {
        paidRunsCents += amt;
        paidRunsCount += cnt;
        historyCount += cnt;
      } else if (row.status === "CANCELLED") {
        historyCount += cnt;
      } else {
        openRunsCents += amt;
        openRunsCount += cnt;
        if (row.status === "DRAFT" || row.status === "PENDING_APPROVAL") {
          pendingApprovalCents += amt;
          pendingRunsCount += cnt;
        }
        if (row.status === "APPROVED" || row.status === "PROCESSING") {
          readyForSpeiCount += cnt;
        }
      }
    }

    const total = Number(countRows[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      paymentRuns: pageRows.map((r) => ({
        ...r,
        branchName: r.branchId ? r.branchName || "Sucursal" : null,
      })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
      },
      summary: {
        openRunsCents,
        openRunsCount,
        paidRunsCents,
        paidRunsCount,
        pendingApprovalCents,
        pendingRunsCount,
        readyForSpeiCount,
        historyCount,
      },
    };
  }

  /**
   * Fetch all recurring contracts for a company with vendor and branch enrichment.
   */
  static async getRecurringContracts(companyId: string) {
    const contracts = await db.query.recurringContracts.findMany({
      where: eq(recurringContracts.companyId, companyId),
      orderBy: (contracts, { asc }) => [asc(contracts.createdAt)],
    });

    const supplierIds = contracts.map(c => c.supplierId).filter(Boolean);
    const branchIds = contracts.map(c => c.branchId).filter(Boolean) as string[];

    const supplierMap = new Map<string, string>();
    if (supplierIds.length > 0) {
      const suppList = await db.query.suppliers.findMany({
        where: inArray(suppliers.id, supplierIds),
        columns: { id: true, name: true }
      });
      suppList.forEach(s => supplierMap.set(s.id, s.name));
    }

    const branchMap = new Map<string, string>();
    if (branchIds.length > 0) {
      const branchList = await db.query.branches.findMany({
        where: inArray(branches.id, branchIds),
        columns: { id: true, name: true }
      });
      branchList.forEach(b => branchMap.set(b.id, b.name));
    }

    return contracts.map(c => ({
      ...c,
      vendorName: supplierMap.get(c.supplierId) || null,
      branchName: c.branchId ? branchMap.get(c.branchId) || "Sucursal" : "Todas las sucursales",
    }));
  }

  /**
   * La validación de una factura contra su contrato recurrente vive en
   * `lib/services/recurring-contract-variance.ts`.
   *
   * Aquí existía `validateInvoiceAgainstContract`, que nadie llamaba y que
   * duplicaba con otro criterio de severidad la regla que sí corre en
   * `control-interno-service`. Además elegía contrato con
   * `contracts.find(...) || contracts[0]`: con dos contratos del mismo
   * proveedor tomaba el primero que devolviera la base de datos. Dos
   * implementaciones de una regla de dinero, una sin ejecutar, es una
   * invitación a arreglar la equivocada.
   */

  /**
   * Transition the status of a payment run with dual-signature segregation of duties (Módulo 6.2).
   *
   * La doble firma sólo vale si la corrida no puede saltarse el estado en que
   * se firma. Antes esta función aceptaba cualquier valor del enum, así que un
   * `PATCH {"status":"COMPLETED"}` sobre una corrida en `DRAFT` la cerraba y
   * marcaba sus facturas como pagadas sin que nadie la aprobara: la regla de
   * segregación de abajo sólo corre cuando `newStatus === "APPROVED"`, y a
   * `APPROVED` nunca hacía falta pasar.
   *
   * `companyId` viene de la sesión y se repite en el `WHERE` del `UPDATE`, no
   * sólo en la lectura: entre leer y escribir hay una ventana, y es el mismo
   * criterio que ya usa `approveOperatingExpense`.
   *
   * `actorRole` es **obligatorio** (C18). Antes el filtro de rol vivía en el
   * cuerpo de la ruta `PATCH .../status` y el servicio no lo veía: cualquier
   * otra entrada —acción de servidor, script, workflow— podía cambiar el estado
   * de una corrida sin ser administrador. Ahora la regla vive donde se escribe,
   * y la ruta es la segunda red.
   *
   * El orden de las tres comprobaciones es el que la pantalla cuenta también:
   * primero la pertenencia (404, que no filtra que exista), después el filtro
   * de rol (403) y por último la máquina de estados (400). Un estado imposible
   * se explica como estado, no como permiso.
   */
  static async updatePaymentRunStatus(
    paymentRunId: string,
    companyId: string,
    newStatus: typeof paymentRunStatusEnum.enumValues[number],
    userId: string,
    actorRole: Role
  ) {
    const currentRun = await db.query.paymentRuns.findFirst({
      where: and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId)),
    });

    if (!currentRun) throw ApiError.notFound("Corrida de pago no encontrada");
    if (currentRun.cashSourceId && newStatus !== "CANCELLED")
      throw ApiError.conflict("Las corridas en efectivo aún no admiten ejecución.");

    const paso = pasoDeDestino(newStatus as EstadoCorrida);
    if (paso) {
      // Sólo el filtro de rol: el estado lo responde `assertPaymentRunTransition`
      // justo debajo, con su mensaje propio. Un 403 explica una falta de
      // permisos y un 400 una corrida que todavía no llegó; mezclarlos obliga al
      // operador a leer un motivo que no corresponde a lo que hizo.
      const veredicto = filtroDeRol(paso, {
        role: actorRole,
        esPreparador: currentRun.preparedBy === userId,
      });
      if (!veredicto.permitido) {
        throw ApiError.forbidden(veredicto.motivo ?? "No tienes permisos para esta operación de tesorería.");
      }
    }

    assertPaymentRunTransition(currentRun.status, newStatus);

    const updateData: any = { status: newStatus, updatedAt: new Date() };

    // Firma que hay que completar dentro de la transacción (S-3): la segunda
    // firma de un pago que supera el umbral de doble firma.
    let firmaParaCompletar: string | null = null;

    // Regla de Segregación de Funciones: Quien prepara NO puede auto-aprobar (Módulo 6.2)
    if (newStatus === "APPROVED") {
      if (currentRun.preparedBy === userId) {
        throw ApiError.forbidden("Segregación de funciones: El usuario que preparó la corrida de pago no puede auto-aprobarla (se requiere doble firma de un segundo usuario autorizado).");
      }

      // S-3 (Phase -1): doble firma por encima del umbral configurable.
      // Reutiliza `payment_approvals` (migración 0028), que existía sin writer.
      const config = await getTenantOperatingConfig(companyId);
      if (requiereDobleFirma(currentRun.totalAmountCents, config.doubleApprovalThresholdCents)) {
        const [firmaExistente] = await db
          .select()
          .from(paymentApprovals)
          .where(
            and(
              eq(paymentApprovals.companyId, companyId),
              eq(paymentApprovals.paymentRef, paymentRunId),
              eq(paymentApprovals.paymentRefType, "PAYMENT_RUN")
            )
          )
          .orderBy(desc(paymentApprovals.requestedAt))
          .limit(1);

        const veredicto = evaluarFirmaPago({
          actorId: userId,
          preparadorId: currentRun.preparedBy,
          firmas: {
            approvedBy: firmaExistente?.approvedBy ?? null,
            secondApprovedBy: firmaExistente?.secondApprovedBy ?? null,
          },
        });

        if (veredicto.accion === "DENEGAR") {
          throw ApiError.forbidden(veredicto.motivo);
        }

        if (veredicto.accion === "REGISTRAR_PRIMERA") {
          // La primera firma no aprueba la corrida; valida sus fuentes en la
          // misma transacción y notifica la firma faltante después del COMMIT.
          await db.transaction(async tx => {
            const [run] = await tx.select({ status: paymentRuns.status }).from(paymentRuns)
              .where(and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId))).for("update");
            if (run?.status !== "PENDING_APPROVAL") throw ApiError.conflict("La corrida cambió de estado. Recárgala antes de firmar.");
            const items = await tx.select().from(paymentRunItems).where(eq(paymentRunItems.paymentRunId, paymentRunId));
            await assertPaymentSources(tx, companyId, items.filter(i => i.settlementStatus !== "CONFIRMED" && i.settlementStatus !== "FAILED"));
            await tx.insert(paymentApprovals).values({
              companyId,
              branchId: currentRun.branchId,
              amountCents: currentRun.totalAmountCents,
              currency: currentRun.currency,
              paymentRef: paymentRunId,
              paymentRefType: "PAYMENT_RUN",
              status: "PENDING",
              requestedBy: currentRun.preparedBy ?? userId,
              approvedBy: userId,
            });
          });
          throw ApiError.conflict(
            "Primera firma registrada. Esta corrida supera el umbral de doble firma: falta la aprobación de un segundo usuario autorizado."
          );
        }

        // REGISTRAR_SEGUNDA → se completa dentro de la transacción que aprueba.
        firmaParaCompletar = firmaExistente!.id;
      }

      updateData.approvedBy = userId;
    }

    // El cambio de estado y el marcado de facturas van en la misma transacción:
    // antes eran dos escrituras sueltas y un fallo entre ellas dejaba la
    // corrida cerrada con sus facturas todavía abiertas, que es la forma de
    // pagar dos veces la misma factura.
    return db.transaction(async (tx) => {
      // La segunda firma y la aprobación de la corrida son atómicas: si una
      // falla, ninguna queda. La primera firma se persistió fuera (ver arriba).
      if (["PENDING_APPROVAL", "APPROVED", "PROCESSING"].includes(newStatus)) {
        await tx.select({ id: paymentRuns.id }).from(paymentRuns)
          .where(and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId))).for("update");
        const items = await tx.select().from(paymentRunItems).where(eq(paymentRunItems.paymentRunId, paymentRunId));
        await assertPaymentSources(tx, companyId, items.filter(i => i.settlementStatus !== "CONFIRMED" && i.settlementStatus !== "FAILED"));
      }
      if (firmaParaCompletar) {
        await tx
          .update(paymentApprovals)
          .set({ secondApprovedBy: userId, status: "APPROVED", approvedAt: new Date() })
          .where(eq(paymentApprovals.id, firmaParaCompletar));
      }

      const txUpdateData: any = { ...updateData };

      // Emitir folio consecutivo CP al formalizar (DRAFT → PENDING_APPROVAL),
      // igual que OC/OS para que los borradores cancelados no dejen huecos.
      if (
        currentRun.status === "DRAFT" &&
        newStatus === "PENDING_APPROVAL" &&
        !parseFolio(currentRun.folio)
      ) {
        const issued = await nextFolio({
          companyId,
          branchId: currentRun.branchId,
          docType: "CP",
          tx,
        });
        txUpdateData.folio = issued.folio;
      }

      const [updatedRun] = await tx
        .update(paymentRuns)
        .set(txUpdateData)
        .where(
          and(
            eq(paymentRuns.id, paymentRunId),
            eq(paymentRuns.companyId, companyId),
            // Cerrojo optimista sobre el estado leído: dos transiciones
            // simultáneas dejaban de ser válidas en cuanto la primera aplicaba.
            eq(paymentRuns.status, currentRun.status)
          )
        )
        .returning();

      if (!updatedRun) {
        throw ApiError.badRequest(
          "Esta corrida cambió de estado mientras la actualizabas. Recárgala para ver cómo quedó."
        );
      }

      // Al cerrar se salda lo que tiene comprobante, y sólo eso.
      //
      // Las partidas confirmadas ya saldaron su documento al confirmarse; esta
      // pasada es la red de seguridad para cualquier corrida que llegara al
      // cierre sin ese paso, y es idempotente. Las rechazadas **no** se tocan:
      // su documento sigue abierto porque el dinero no llegó, y cerrarlas como
      // pagadas era exactamente el agujero que la liquidación por partida
      // cierra.
      if (newStatus === "COMPLETED") {
        const items = await tx.query.paymentRunItems.findMany({
          where: eq(paymentRunItems.paymentRunId, paymentRunId),
        });

        const cierre = revisarCierreCorrida(items);
        if (!cierre.ok) {
          throw ApiError.badRequest(cierre.mensaje);
        }

        await saldarDocumentosDePartidas(
          tx,
          items.filter((i) => i.settlementStatus === "CONFIRMED"),
          userId,
          companyId
        );
      }

      return updatedRun;
    });
  }

  /**
   * Liquida una partida individual dentro de una corrida de pago (Módulo 6.2).
   */
  static async settlePaymentRunItem(params: {
    paymentRunId: string;
    itemId: string;
    companyId: string;
    settlementStatus: "CONFIRMED" | "FAILED";
    userId: string;
    /** Obligatorio (C18): liquidar confirma que el dinero salió. */
    actorRole: Role;
    reference?: string | null;
    failureReason?: string | null;
    notes?: string | null;
  }) {
    const {
      paymentRunId,
      itemId,
      companyId,
      settlementStatus,
      userId,
      actorRole,
      reference,
      failureReason,
      notes,
    } = params;

    const run = await db.query.paymentRuns.findFirst({
      where: and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId)),
    });

    if (!run) throw ApiError.notFound("Corrida de pago no encontrada");

    // C18 — el filtro va en el servicio, no en la ruta. Confirmar una partida
    // salda su documento: es escribir que el dinero salió, y lo exige el mismo
    // rol que firma la corrida.
    const veredicto = filtroDeRol("LIQUIDAR", { role: actorRole });
    if (!veredicto.permitido) {
      throw ApiError.forbidden(veredicto.motivo ?? "No tienes permisos para esta operación de tesorería.");
    }

    if (!puedeLiquidarCorrida(run.status)) {
      throw ApiError.badRequest(motivoNoLiquidable(run.status));
    }

    const evidencia = validarEvidenciaLiquidacion({
      settlement: settlementStatus,
      reference,
      failureReason,
    });
    if (!evidencia.ok) {
      throw ApiError.badRequest(evidencia.motivo);
    }

    return db.transaction(async (tx) => {
      // Serializa liquidación y cambios de corrida; la decisión usa el estado
      // actual bajo cerrojo, nunca la lectura anterior a la transacción.
      const [currentRun] = await tx.select({ status: paymentRuns.status }).from(paymentRuns)
        .where(and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId)))
        .for("update").limit(1);
      if (!currentRun) throw ApiError.notFound("Corrida de pago no encontrada");
      if (!puedeLiquidarCorrida(currentRun.status)) {
        throw ApiError.badRequest(motivoNoLiquidable(currentRun.status));
      }
      const [item] = await tx.select().from(paymentRunItems).where(and(
        eq(paymentRunItems.id, itemId), eq(paymentRunItems.paymentRunId, paymentRunId)
      )).for("update").limit(1);
      if (!item) throw ApiError.notFound("Partida de la corrida no encontrada");
      const decision = decidirLiquidacion(item.settlementStatus, settlementStatus);
      if (!decision.ok) throw ApiError.badRequest(decision.motivo);
      if (decision.accion === "SIN_CAMBIO") return { item, accion: "SIN_CAMBIO" as const };

      if (settlementStatus === "CONFIRMED") await assertPaymentSources(tx, companyId, [item]);

      const updateData: Partial<typeof paymentRunItems.$inferInsert> = {
        settlementStatus,
        settledAt: new Date(),
        settledBy: userId,
        settlementNotes: notes !== undefined ? notes : item.settlementNotes,
      };

      if (isAccountingPostingEnabled() && item.itemType === "INVOICE" && settlementStatus === "CONFIRMED") {
        await setTenantContext(tx, { companyId, actorId: userId });
        const remaining = await remainingInvoiceCentsIn(tx, companyId, item.referenceId);
        if (item.amountCents > remaining) throw ApiError.conflict("El abono excede el saldo actual de la factura.");
      }

      if (settlementStatus === "CONFIRMED") {
        updateData.settlementReference = reference;
        updateData.failureReason = null;
      } else {
        updateData.failureReason = failureReason;
      }

      const [updatedItem] = await tx
        .update(paymentRunItems)
        .set(updateData)
        .where(eq(paymentRunItems.id, itemId))
        .returning();

      if (
        settlementStatus === "CONFIRMED" &&
        (aplicaEspejoDocumento(item.itemType) ||
          (isAccountingPostingEnabled() &&
            (item.itemType === "PAYROLL" || item.itemType === "PETTY_CASH_REIMBURSEMENT")))
      ) {
        await saldarDocumentosDePartidas(
          tx,
          [{ ...item, settledAt: updateData.settledAt as Date }],
          userId,
          companyId
        );
      }

      if (settlementStatus === "CONFIRMED") {
        await syncPaymentRequestSettlementInTx(tx, {
          companyId,
          itemType: item.itemType,
          referenceId: item.referenceId,
          amountCents: item.amountCents,
          paymentRunId,
        });
      }

      // FC-09: un rechazo no deja salida definitiva. La aplicación pendiente se
      // marca FAILED para que el gasto conserve su saldo y no se contabilice.
      if (isAccountingPostingEnabled() && item.itemType === "OPERATING_EXPENSE" && settlementStatus === "FAILED") {
        await setTenantContext(tx, { companyId, actorId: userId });
        const [application] = await tx.select().from(expensePayments).where(and(
          eq(expensePayments.companyId, companyId),
          eq(expensePayments.paymentRunItemId, item.id),
        )).limit(1);
        if (application) {
          await failPaymentIn(tx, companyId, userId, {
            paymentId: application.id,
            reason: failureReason ?? "Pago rechazado en tesorería.",
          });
        }
      }

      return { item: updatedItem, accion: decision.accion };
    });
  }

  /**
   * Genera el layout de dispersión bancaria para transferencias masivas SPEI (Módulo 6.2).
   *
   * **Es una operación de tesorería, no la lectura de un reporte.** El archivo
   * lleva CLABEs de 18 dígitos en claro de todos los proveedores de la corrida,
   * así que la ruta que lo expone exige rol de gate y registra la descarga en
   * `data_access_logs` (A2.2). Aquí se aplica la otra mitad de la regla: no se
   * genera archivo de una corrida que nadie firmó.
   *
   * Antes de A2.3 esto emitía `************1234` en vez de la CLABE —un archivo
   * que ningún banco acepta—, una referencia igual para toda la corrida y
   * distinta en cada descarga, y sólo las partidas `INVOICE`: nómina, caja chica
   * e impuestos se descartaban en silencio y el `recordCount` no cuadraba con el
   * total de la corrida.
   *
   * Facturas y cuentas bancarias se resuelven por lote. La validación del
   * comprobante de cada gasto operativo conserva sus controles individuales.
   */
  static async generateBankDisbursementLayout(
    paymentRunId: string,
    companyId: string,
    /** Obligatorio (C18). La ruta ya lo exigía con `requireRoleApi`; el servicio también. */
    actorRole: Role,
    format: BankLayoutFormat = "SPEI_CSV"
  ): Promise<BankDisbursementLayout> {
    const run = await db.query.paymentRuns.findFirst({
      where: and(eq(paymentRuns.id, paymentRunId), eq(paymentRuns.companyId, companyId)),
    });

    if (!run) throw ApiError.notFound("Corrida de pago no encontrada");

    if (run.cashSourceId) throw ApiError.badRequest("Una corrida en efectivo no genera dispersión bancaria.");
    const veredictoDescarga = filtroDeRol("DESCARGAR", { role: actorRole });
    if (!veredictoDescarga.permitido) {
      throw ApiError.forbidden(
        veredictoDescarga.motivo ?? "No tienes permisos para esta operación de tesorería."
      );
    }

    if (!ESTADOS_DISPERSABLES.includes(run.status)) {
      throw ApiError.badRequest(
        `Esta corrida está en "${ETIQUETA_ESTADO[run.status]}" y todavía no se ha autorizado. ` +
          "Un archivo de dispersión sólo se genera de una corrida aprobada: es el archivo que se sube al banco."
      );
    }

    const items = await db.query.paymentRunItems.findMany({
      where: eq(paymentRunItems.paymentRunId, paymentRunId),
      orderBy: (i, { asc }) => [asc(i.createdAt), asc(i.id)],
    });

    // ── Partidas que ya no deben viajar ──────────────────────────────────
    // Una partida confirmada o rechazada no se vuelve a mandar al banco:
    // reenviar la confirmada dispersaría el mismo dinero dos veces, y
    // reintentar el renglón que el banco ya devolvió vuelve a fallar. Se
    // separan antes de resolver CLABEs para que ni siquiera entren al archivo.
    const partidasVigentes = items.filter(
      (i) => motivoExclusionPorLiquidacion(i) === null
    );

    await db.transaction(tx => assertPaymentSources(tx, companyId, partidasVigentes));

    if (run.sourceBankAccountId) {
      const currentNumber = await treasurySourceNumber(companyId, run.sourceBankAccountId);
      if (currentNumber !== run.sourceAccount) {
        throw ApiError.conflict("El número de la cuenta de origen cambió después de preparar la corrida. Prepara una nueva corrida antes de dispersar.");
      }
    } else if (isAccountingPostingEnabled() && items.some(item => item.itemType === "OPERATING_EXPENSE")) {
      throw ApiError.badRequest("La corrida no identifica una cuenta bancaria de origen del catálogo. Prepara una nueva con su cuenta antes de dispersar gastos.");
    }
    const sourceAcc = sanearTexto(run.sourceAccount || "", 20) || "SIN_CUENTA_ORIGEN";

    const renglones: RenglonDispersion[] = [];
    const excluidas: PartidaExcluida[] = [];
    const avisos: string[] = [];

    // ── Facturas ───────────────────────────────────────────────────────────
    const facturaItems = partidasVigentes.filter((i) => i.itemType === "INVOICE");

    if (facturaItems.length > 0) {
      const filas = await db
        .select({
          id: invoices.id,
          folio: invoices.folio,
          uuid: invoices.uuid,
          supplierId: invoices.supplierId,
          supplierName: suppliers.name,
        })
        .from(invoices)
        .leftJoin(suppliers, eq(invoices.supplierId, suppliers.id))
        .where(
          and(
            eq(invoices.companyId, companyId),
            inArray(
              invoices.id,
              facturaItems.map((i) => i.referenceId)
            )
          )
        );

      const facturaPorId = new Map(filas.map((f) => [f.id, f]));

      // Una sola consulta para todas las cuentas del lote: las congeladas en
      // cada partida y las vigentes de cada proveedor. Se piden las dos porque
      // la corrida se dispersa contra la que se autorizó, y la diferencia entre
      // ambas es justo lo que hay que declarar.
      const { porProveedor, porId } = await getSupplierBankAccountsForPayment({
        companyId,
        supplierIds: filas.map((f) => f.supplierId).filter(Boolean) as string[],
        accountIds: facturaItems
          .map((i) => i.bankAccountId)
          .filter(Boolean) as string[],
      });

      for (const item of facturaItems) {
        const factura = facturaPorId.get(item.referenceId);

        if (!factura) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo:
              "La factura referenciada no existe o no pertenece a esta empresa. Quita la partida de la corrida.",
          });
          continue;
        }

        const etiquetaFactura = factura.folio || factura.uuid.slice(0, 8);

        if (!factura.supplierId) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `La factura ${etiquetaFactura} no tiene proveedor asignado: no hay a quién transferirle.`,
          });
          continue;
        }

        // Prioridad a la cuenta congelada: la corrida se firmó contra ella.
        const congelada = item.bankAccountId ? porId.get(item.bankAccountId) : undefined;
        const vigente = porProveedor.get(factura.supplierId);
        const cuenta = congelada ?? vigente;

        if (!cuenta) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `"${factura.supplierName || "El proveedor"}" no tiene cuenta CLABE verificada y activa. Verifícala antes de dispersar.`,
          });
          continue;
        }

        if (!item.bankAccountId) {
          avisos.push(
            `La partida de la factura ${etiquetaFactura} se agregó antes de que se congelara la cuenta bancaria, así que se dispersa contra la cuenta verificada vigente (••••${cuenta.clabeLast4}).`
          );
        } else if (vigente && vigente.accountId !== cuenta.accountId) {
          // No se cambia la cuenta sola: el archivo sale contra la firmada y se
          // dice en voz alta. Cambiar de destino sin una segunda firma es el
          // fraude que todo el módulo de verificación existe para impedir.
          avisos.push(
            `"${factura.supplierName || "El proveedor"}" registró una cuenta distinta (••••${vigente.clabeLast4}) después de que se autorizó esta corrida. El archivo se genera contra la cuenta que se firmó (••••${cuenta.clabeLast4}).`
          );
        }

        renglones.push({
          itemId: item.id,
          clabe: cuenta.clabe,
          bankName: cuenta.bankName,
          beneficiario: cuenta.accountHolderName || factura.supplierName || "PROVEEDOR",
          amountCents: item.amountCents,
          concepto: `PAGO FAC ${etiquetaFactura}`,
        });
      }
    }

    // ── Gastos operativos ────────────────────────────────────────────────
    // Simétrico al bloque de facturas: resuelve `payee_bank_accounts` por
    // lote (congelada + vigente) y arma renglones contra la contraparte del
    // gasto, no del proveedor de mercancía.
    const gastoItems = partidasVigentes.filter((i) => i.itemType === "OPERATING_EXPENSE");

    if (gastoItems.length > 0) {
      const filasGasto = await db
        .select({
          id: operatingExpenses.id,
          description: operatingExpenses.description,
          payeeId: operatingExpenses.payeeId,
          payeeName: payees.name,
        })
        .from(operatingExpenses)
        .leftJoin(payees, eq(operatingExpenses.payeeId, payees.id))
        .where(
          and(
            eq(operatingExpenses.companyId, companyId),
            inArray(
              operatingExpenses.id,
              gastoItems.map((i) => i.referenceId)
            )
          )
        );

      const gastoPorId = new Map(filasGasto.map((g) => [g.id, g]));

      const { porPayee, porId: porIdPayee } = await getPayeeBankAccountsForPayment({
        companyId,
        payeeIds: filasGasto.map((g) => g.payeeId).filter(Boolean) as string[],
        accountIds: gastoItems
          .map((i) => i.payeeBankAccountId)
          .filter(Boolean) as string[],
      });

      for (const item of gastoItems) {
        const gasto = gastoPorId.get(item.referenceId);

        if (!gasto) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo:
              "El gasto operativo referenciado no existe o no pertenece a esta empresa. Quita la partida de la corrida.",
          });
          continue;
        }

        const etiquetaGasto = gasto.description || item.id.slice(0, 8);

        if (!gasto.payeeId) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `El gasto "${etiquetaGasto}" no tiene contraparte asignada: no hay a quién transferirle.`,
          });
          continue;
        }

        const congeladaPayee = item.payeeBankAccountId ? porIdPayee.get(item.payeeBankAccountId) : undefined;
        const vigentePayee = porPayee.get(gasto.payeeId);
        const cuentaPayee = congeladaPayee ?? vigentePayee;

        if (!cuentaPayee) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `"${gasto.payeeName || "La contraparte"}" no tiene cuenta CLABE verificada y activa. Verifícala antes de dispersar.`,
          });
          continue;
        }

        if (!item.payeeBankAccountId) {
          avisos.push(
            `La partida del gasto "${etiquetaGasto}" se agregó antes de que se congelara la cuenta bancaria, así que se dispersa contra la cuenta verificada vigente (••••${cuentaPayee.clabeLast4}).`
          );
        } else if (vigentePayee && vigentePayee.accountId !== cuentaPayee.accountId) {
          avisos.push(
            `"${gasto.payeeName || "La contraparte"}" registró una cuenta distinta (••••${vigentePayee.clabeLast4}) después de que se autorizó esta corrida. El archivo se genera contra la cuenta que se firmó (••••${cuentaPayee.clabeLast4}).`
          );
        }

        renglones.push({
          itemId: item.id,
          clabe: cuentaPayee.clabe,
          bankName: cuentaPayee.bankName,
          beneficiario: cuentaPayee.accountHolderName || gasto.payeeName || "CONTRAPARTE",
          amountCents: item.amountCents,
          concepto: `PAGO GASTO ${etiquetaGasto}`,
        });
      }
    }

    // ── Órdenes de servicio ──────────────────────────────────────────────
    const osItems = partidasVigentes.filter((i) => i.itemType === "SERVICE_ORDER");

    if (osItems.length > 0) {
      const filasOs = await db
        .select({
          id: serviceOrders.id,
          folio: serviceOrders.folio,
          payeeId: sql<string | null>`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId})`,
          payeeName: payees.name,
        })
        .from(serviceOrders)
        .leftJoin(
          invoices,
          and(
            eq(invoices.serviceOrderId, serviceOrders.id),
            eq(invoices.companyId, companyId),
            eq(invoices.destination, "SERVICE_ORDER"),
          ),
        )
        .leftJoin(serviceProviders, eq(serviceOrders.serviceProviderId, serviceProviders.id))
        .leftJoin(
          payees,
          and(
            sql`coalesce(${invoices.payeeId}, ${serviceProviders.payeeId}) = ${payees.id}`,
            eq(payees.companyId, companyId),
          ),
        )
        .where(
          and(
            eq(serviceOrders.companyId, companyId),
            inArray(
              serviceOrders.id,
              osItems.map((i) => i.referenceId),
            ),
          ),
        );

      const osPorId = new Map(filasOs.map((o) => [o.id, o]));

      const { porPayee: osPorPayee, porId: osPorIdPayee } = await getPayeeBankAccountsForPayment({
        companyId,
        payeeIds: filasOs.map((o) => o.payeeId).filter(Boolean) as string[],
        accountIds: osItems.map((i) => i.payeeBankAccountId).filter(Boolean) as string[],
      });

      for (const item of osItems) {
        const os = osPorId.get(item.referenceId);

        if (!os) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo:
              "La orden de servicio referenciada no existe o no pertenece a esta empresa. Quita la partida de la corrida.",
          });
          continue;
        }

        if (!os.payeeId) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `La orden de servicio ${os.folio} no tiene contraparte asignada: no hay a quién transferirle.`,
          });
          continue;
        }

        const congeladaOs = item.payeeBankAccountId ? osPorIdPayee.get(item.payeeBankAccountId) : undefined;
        const vigenteOs = osPorPayee.get(os.payeeId);
        const cuentaOs = congeladaOs ?? vigenteOs;

        if (!cuentaOs) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `"${os.payeeName || "La contraparte"}" no tiene cuenta CLABE verificada y activa. Verifícala antes de dispersar.`,
          });
          continue;
        }

        if (item.payeeBankAccountId && vigenteOs && vigenteOs.accountId !== cuentaOs.accountId) {
          avisos.push(
            `"${os.payeeName || "La contraparte"}" registró una cuenta distinta (••••${vigenteOs.clabeLast4}) después de que se autorizó esta corrida. El archivo se genera contra la cuenta que se firmó (••••${cuentaOs.clabeLast4}).`
          );
        }

        renglones.push({
          itemId: item.id,
          clabe: cuentaOs.clabe,
          bankName: cuentaOs.bankName,
          beneficiario: cuentaOs.accountHolderName || os.payeeName || "CONTRAPARTE",
          amountCents: item.amountCents,
          concepto: `PAGO OS ${os.folio}`,
        });
      }
    }

    // ── Nómina ─────────────────────────────────────────────────────────────
    const nominaItems = partidasVigentes.filter((i) => i.itemType === "PAYROLL");

    if (nominaItems.length > 0) {
      await withCompanyContext({ companyId }, async tx => {
        for (const item of nominaItems) {
          if (!item.payrollSnapshot) {
            throw ApiError.conflict("La partida histórica no conserva un reparto de nómina autorizado; requiere revisión y nueva preparación.");
          }
          const current = await loadPayrollPaymentSnapshot(tx, companyId, item.referenceId);
          if (!samePayrollSnapshot(item.payrollSnapshot, current) || item.amountCents !== current.netCents) {
            throw ApiError.conflict("El reparto de nómina cambió respecto a lo autorizado; revisa los recibos y prepara una nueva autorización.");
          }
        }
      });
      const recibos = await withCompanyContext({ companyId }, (tx) => tx
        .select({
          runId: payrollPayslips.runId,
          payslipId: payrollPayslips.id,
          userId: payrollPayslips.userId,
          userName: users.name,
          bankName: employeeProfiles.bankName,
          clabe: employeeProfiles.clabe,
        })
        .from(payrollPayslips)
        .innerJoin(payrollRuns, and(eq(payrollPayslips.runId, payrollRuns.id), eq(payrollRuns.companyId, companyId)))
        // Conservar recibos inconsistentes sin datos bancarios: sinClabe
        // excluye toda la nómina y evita emitir transferencias parciales.
        .leftJoin(users, and(eq(payrollPayslips.userId, users.id), eq(users.companyId, companyId)))
        .leftJoin(employeeProfiles, eq(users.id, employeeProfiles.userId))
        .where(
          inArray(
            payrollPayslips.runId,
            nominaItems.map((i) => i.referenceId)
          )
        ));

      // Las CLABEs de empleado viven cifradas cuando `PULSO_ENCRYPT_PII` está
      // encendido. La versión por lote desenvuelve el DEK una sola vez.
      const descifrados = (await decryptProfileRecords(
        companyId,
        recibos as unknown as Record<string, unknown>[]
      )) as Array<Record<string, unknown>>;

      const porCorrida = new Map<string, Array<Record<string, unknown>>>();
      for (const recibo of descifrados) {
        const runIdRecibo = recibo.runId as string;
        const lista = porCorrida.get(runIdRecibo) ?? [];
        lista.push(recibo);
        porCorrida.set(runIdRecibo, lista);
      }

      for (const item of nominaItems) {
        const lista = porCorrida.get(item.referenceId) ?? [];

        if (lista.length === 0) {
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo:
              "La corrida de nómina referenciada no tiene recibos calculados: no hay CLABEs contra las cuales dispersar.",
          });
          continue;
        }

        const frozenReceipts = item.payrollSnapshot!.receipts;
        const frozenById = new Map(frozenReceipts.map(receipt => [receipt.payslipId, receipt]));
        if (lista.length !== frozenReceipts.length || lista.some(row =>
          frozenById.get(String(row.payslipId))?.employeeId !== row.userId)) {
          throw ApiError.conflict("Los recibos de nómina cambiaron respecto al reparto autorizado.");
        }
        const frozenReceipt = (row: Record<string, unknown>) => frozenById.get(String(row.payslipId))!;
        const netTotal = payrollNetTotal(frozenReceipts);
        if (netTotal !== item.amountCents) {
          throw ApiError.conflict("El neto documentado de nómina no coincide con el importe autorizado. Revisa la partida y prepara una nueva autorización antes de dispersar.");
        }
        const payable = lista.filter((r) => payrollNetCents(frozenReceipt(r)) > 0);
        const sinClabe = payable.filter((r) => !esClabe(r.clabe as string | null));

        if (sinClabe.length > 0) {
          const nombres = sinClabe
            .map((r) => (r.userName as string) || (r.userId as string))
            .slice(0, 3)
            .join(", ");
          excluidas.push({
            itemId: item.id,
            itemType: item.itemType,
            amountCents: item.amountCents,
            motivo: `${sinClabe.length} de ${lista.length} empleados de esta nómina no tienen CLABE capturada (${nombres}${sinClabe.length > 3 ? "…" : ""}). Captúralas antes de dispersar: un archivo parcial le paga a unos y a otros no, sin decirlo.`,
          });
          continue;
        }

        // Each employee receives documented net; fully withheld receipts emit no transfer.
        for (const recibo of payable) {
          renglones.push({
            itemId: `${item.id}:${recibo.userId as string}`,
            clabe: String(recibo.clabe),
            bankName: (recibo.bankName as string) || "BANCO",
            beneficiario: (recibo.userName as string) || "EMPLEADO",
            amountCents: payrollNetCents(frozenReceipt(recibo)),
            concepto: "NOMINA",
          });
        }

        avisos.push(
          `La nómina se dispersa en ${payable.length} transferencias por el neto documentado de cada recibo, después de deducciones. Los recibos con neto cero no generan transferencia.`
        );
      }
    }

    // ── Lo que no se dispersa por SPEI, declarado ─────────────────────────
    for (const item of partidasVigentes) {
      const motivo = MOTIVO_NO_DISPERSABLE[item.itemType];
      if (!motivo) continue;
      excluidas.push({
        itemId: item.id,
        itemType: item.itemType,
        amountCents: item.amountCents,
        motivo,
      });
    }

    // ── Partidas ya liquidadas, declaradas ───────────────────────────────
    // No viajan, y el motivo se enuncia en vez de restarlas en silencio: el
    // total del archivo tiene que poder cuadrarse contra el de la corrida.
    for (const item of items) {
      const motivo = motivoExclusionPorLiquidacion(item);
      if (!motivo) continue;
      excluidas.push({
        itemId: item.id,
        itemType: item.itemType,
        amountCents: item.amountCents,
        motivo,
      });
    }

    if (renglones.length === 0) {
      throw ApiError.badRequest(
        "Ninguna partida de esta corrida se puede dispersar por SPEI. " +
          excluidas.map((e) => e.motivo).join(" ") +
          " Un archivo vacío es un intento perdido en el portal del banco; se prefiere decirlo aquí."
      );
    }

    // ── Armado del archivo ────────────────────────────────────────────────
    const referencias = asignarReferencias(renglones.map((r) => r.itemId));

    const lines: string[] = [
      "CUENTA_ORIGEN,CLABE_DESTINO,BANCO_DESTINO,BENEFICIARIO,MONTO_PESOS,CONCEPTO,REFERENCIA",
    ];

    let totalCents = 0;
    for (const r of renglones) {
      const amountPesos = (r.amountCents / 100).toFixed(2);
      const ref = referencias.get(r.itemId)!;

      // Escape de CSV real: un proveedor llamado `Distribuidora "El Norte",
      // S.A.` partía la fila en dos y desalineaba todas las columnas de esa
      // línea — el banco leía el nombre como monto.
      lines.push(
        [
          csv(sourceAcc),
          csv(r.clabe),
          csv(sanearTexto(r.bankName, 30)),
          csv(sanearTexto(r.beneficiario, 40)),
          amountPesos,
          csv(sanearTexto(r.concepto, 40)),
          csv(ref),
        ].join(",")
      );

      totalCents += r.amountCents;
    }

    return {
      runId: run.id,
      runTitle: run.title,
      format,
      recordCount: renglones.length,
      itemCount: items.length,
      excludedCount: excluidas.length,
      excludedAmountCents: excluidas.reduce((s, e) => s + e.amountCents, 0),
      excluded: excluidas,
      avisos,
      totalPesos: (totalCents / 100).toFixed(2),
      runTotalPesos: (run.totalAmountCents / 100).toFixed(2),
      content: lines.join("\n"),
    };
  }
}
