import { pgTable, text, timestamp, boolean, uuid, integer, pgEnum, unique, uniqueIndex, index, foreignKey, date, jsonb, check } from "drizzle-orm/pg-core";
import type { PayrollPaymentSnapshot } from "@/lib/treasury/payroll-snapshot";
import { sql } from "drizzle-orm";
import { pgPolicy } from "drizzle-orm/pg-core";
import { companies, branches, legalEntities } from "./core";
import { users } from "./auth";
import { supplierBankAccounts, payees } from "../schema";

export const paymentRunStatusEnum = pgEnum("payment_run_status", [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'PROCESSING',
  'COMPLETED',
  'CANCELLED'
]);

// Eligibility, tenant/branch isolation and write-once identity are enforced by 0214.
export const treasuryCashSources = pgTable("treasury_cash_sources", {
  id: uuid("id").defaultRandom().primaryKey(),
  companyId: uuid("company_id").notNull(),
  branchId: uuid("branch_id").notNull().references(() => branches.id),
  legalEntityId: uuid("legal_entity_id").notNull(),
  accountId: uuid("account_id").notNull(),
  currency: text("currency").notNull().default("MXN"),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at", {withTimezone:true}).defaultNow().notNull(),
  disabledBy: text("disabled_by").references(() => users.id),
  disabledAt: timestamp("disabled_at", {withTimezone:true}),
}, t => [
  unique().on(t.companyId,t.id),
  uniqueIndex("treasury_cash_one_branch").on(t.companyId,t.branchId).where(sql`${t.disabledAt} is null`),
  foreignKey({columns:[t.companyId,t.legalEntityId],foreignColumns:[legalEntities.companyId,legalEntities.id]}),
  pgPolicy("treasury_cash_scope", {using:sql`${t.companyId}=nullif(current_setting('app.current_company_id',true),'')::uuid
    and ${t.branchId}=nullif(current_setting('app.current_branch_id',true),'')::uuid`}),
]).enableRLS();

// Contratos de Gastos Operativos Recurrentes (Renta, CFE, Internet, etc.)
export const recurringContracts = pgTable("recurring_contracts", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id").references(() => branches.id), // Nullable for corporate contracts
  supplierId: uuid("supplier_id").notNull(), 
  /** Contraparte (payee) directa para gastos recurrentes capturados en Finanzas. */
  payeeId: uuid("payee_id").references(() => payees.id),
  
  contractType: text("contract_type").notNull(), // RENTA, SERVICIO_BASICO, MANTENIMIENTO, SOFTWARE
  title: text("title").notNull(),
  description: text("description"),
  
  startDate: timestamp("start_date").notNull(),
  endDate: timestamp("end_date"),
  autoRenew: boolean("auto_renew").default(false).notNull(),
  
  // Monto base esperado en centavos
  baseAmountCents: integer("base_amount_cents").notNull(),
  currency: text("currency").default("MXN").notNull(),
  
  // % de tolerancia para alertas si la factura llega más ALTA (ej. 10 para 10%).
  varianceTolerancePercent: integer("variance_tolerance_percent").default(10).notNull(),

  /**
   * % de tolerancia por DEBAJO del monto base. NULLABLE, y `null` significa
   * "no alertes por debajo" — que es el comportamiento que tenían todos los
   * contratos antes de esta columna.
   *
   * Existe porque un servicio de monto variable se desvía en los dos sentidos y
   * no significan lo mismo. En agua, un consumo disparado es una fuga; en luz,
   * un recibo muy por debajo suele ser lectura estimada de CFE, y el ajuste
   * llega al doble el período siguiente. La renta, en cambio, no tiene por qué
   * alertar hacia abajo nunca: por eso el límite inferior se configura aparte y
   * no se deriva del superior.
   */
  varianceToleranceBelowPercent: integer("variance_tolerance_below_percent"),
  
  paymentFrequency: text("payment_frequency").default("MONTHLY").notNull(), // MONTHLY, QUARTERLY, ANNUAL
  paymentMethod: text("payment_method").default("TRANSFER").notNull(), // DOMICILIADO, TRANSFER
  
  active: boolean("active").default(true).notNull(),
  
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Tesorería - Corridas de Pago (Programa Semanal/Quincenal de Egresos)
export const paymentRuns = pgTable("payment_runs", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  branchId: uuid("branch_id").references(() => branches.id), // Nullable for corporate/all branches
  
  title: text("title").notNull(), // Ej. "Corrida Quincenal 15 Ago 2026"
  /**
   * Folio consecutivo auditable: `DRAFT-XXXXXXXX` en borrador y
   * `CP-[SUCURSAL|CORP]-[AÑO]-[0001]` al enviar a aprobación (DRAFT → PENDING_APPROVAL).
   * Nullable para compatibilidad con corridas históricas previas a la migración 0183.
   */
  folio: text("folio"),
  runDate: timestamp("run_date").notNull(), // Fecha en que se ejecutará el pago
  
  status: paymentRunStatusEnum("status").default("DRAFT").notNull(),
  
  totalAmountCents: integer("total_amount_cents").default(0).notNull(),
  currency: text("currency").default("MXN").notNull(),
  
  // Fuente de los fondos
  sourceAccount: text("source_account"), 
  /** Own bank identity selected at creation; never inferred from its account number. */
  sourceBankAccountId: uuid("source_bank_account_id"),
  cashSourceId: uuid("cash_source_id"),
  
  preparedBy: text("prepared_by").references(() => users.id),
  approvedBy: text("approved_by").references(() => users.id),
  
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, table => [
  foreignKey({ name: "payment_runs_source_bank_company_fk", columns: [table.companyId, table.sourceBankAccountId],
    foreignColumns: [companyBankAccounts.companyId, companyBankAccounts.id] }),
  foreignKey({ name: "tec_run_company", columns: [table.companyId, table.cashSourceId],
    foreignColumns: [treasuryCashSources.companyId, treasuryCashSources.id] }),
  uniqueIndex("payment_runs_company_folio_unique")
    .on(table.companyId, table.folio)
    .where(sql`${table.folio} IS NOT NULL`),
]);

export const paymentRunItemTypeEnum = pgEnum("payment_run_item_type", [
  'INVOICE',
  'PAYROLL',
  'TAXES',
  'PETTY_CASH_REIMBURSEMENT',
  'OTHER',
  /**
   * Gasto operativo autorizado (renta, luz, honorarios...) con `payeeId`.
   *
   * Hasta aquí un gasto `APPROVED` aparecía en `/dashboard/finance/payables`
   * como "por pagar" pero no tenía ningún camino hacia el pago: el switch de
   * `assertCounterpartyPayable` no lo cubría y `OTHER` está prohibido a
   * propósito. Requiere cuenta verificada en `payee_bank_accounts`, igual que
   * una factura requiere una en `supplier_bank_accounts`.
   */
  'OPERATING_EXPENSE',
  /**
   * Orden de servicio cerrada (`service_orders.status = CLOSED`) con CFDI
   * (`invoices.destination = 'SERVICE_ORDER'`) y contraparte verificada en
   * `payee_bank_accounts`.
   */
  'SERVICE_ORDER',
]);

/**
 * Liquidación de una partida: el tramo entre "la corrida salió del banco" y
 * "el dinero llegó".
 *
 * Una corrida tenía un solo estado para todas sus partidas, así que al
 * completarla el servicio marcaba **todas** sus facturas y gastos como pagados.
 * Eso no puede expresar el caso normal de una transferencia rechazada: la
 * corrida se cerraba, el documento quedaba saldado y la deuda desaparecía del
 * libro sin que nadie hubiera recibido el dinero.
 *
 * `PENDING` es el valor de partida de las corridas que ya existían: siguen
 * funcionando, sólo que ahora hay que resolver cada renglón antes de cerrar la
 * corrida.
 */
export const paymentRunItemSettlementEnum = pgEnum("payment_run_item_settlement", [
  'PENDING',
  'CONFIRMED',
  'FAILED',
]);

export const paymentRunItems = pgTable("payment_run_items", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  paymentRunId: uuid("payment_run_id").notNull().references(() => paymentRuns.id, { onDelete: 'cascade' }),
  
  itemType: paymentRunItemTypeEnum("item_type").notNull(),
  
  // Reference IDs can point to different tables based on itemType
  referenceId: text("reference_id").notNull(), 
  
  amountCents: integer("amount_cents").notNull(),

  /** FC-15: immutable receipt allocation; null only for historical/non-payroll items. */
  payrollSnapshot: jsonb("payroll_snapshot").$type<PayrollPaymentSnapshot>(),
  
  notes: text("notes"),

  /**
   * Estado de liquidación individual. `PENDING` hasta que alguien confirma con
   * comprobante o registra el rechazo del banco.
   */
  settlementStatus: paymentRunItemSettlementEnum("settlement_status").default('PENDING').notNull(),

  /** Cuándo y quién resolvió la partida. */
  settledAt: timestamp("settled_at"),
  settledBy: text("settled_by").references(() => users.id),

  /**
   * Referencia, folio o rastro del comprobante con que se confirmó el pago.
   *
   * Es la evidencia mínima del movimiento: sin ella "confirmado" sería una
   * afirmación sin nada que la sostenga. Va en claro porque es el número que se
   * contrasta contra el estado de cuenta, no un dato de la contraparte.
   */
  settlementReference: text("settlement_reference"),

  /** Nota libre de quien liquida (a qué cuenta llegó, quién lo verificó...). */
  settlementNotes: text("settlement_notes"),

  /** Motivo del rechazo bancario. Sin él, una partida fallida no se puede resolver. */
  failureReason: text("failure_reason"),

  /**
   * Cuenta bancaria contra la que se autorizó esta partida, congelada al
   * agregarla a la corrida.
   *
   * Sin este congelado, un proveedor que cambia de CLABE entre la aprobación y
   * la dispersión cobra en la cuenta nueva sin que nadie la vuelva a firmar —
   * que es exactamente el fraude que `supplier_bank_accounts` y su máquina de
   * verificación existen para impedir. El layout resuelve la cuenta al momento
   * de generarse, así que sin snapshot la firma de la corrida no dice nada
   * sobre a dónde va el dinero.
   *
   * Nullable y sin backfill a propósito: las corridas en `DRAFT` ya creadas
   * siguen funcionando y el generador cae a la cuenta verificada vigente,
   * declarándolo en la respuesta.
   */
  bankAccountId: uuid("bank_account_id").references(() => supplierBankAccounts.id),

  /**
   * Cuenta congelada de la contraparte cuando la partida es `OPERATING_EXPENSE`
   * (mismo criterio que `bankAccountId`, pero apuntando a `payee_bank_accounts`
   * en vez de `supplier_bank_accounts`: son dos catálogos de identidad
   * distintos y una sola columna no puede referenciar a los dos a la vez).
   */
  payeeBankAccountId: uuid("payee_bank_account_id").references(() => payeeBankAccounts.id),

  /**
   * Últimos 4 dígitos de la CLABE en el momento de agregar la partida.
   *
   * Se guardan aparte de la llave foránea porque son lo que se le muestra a una
   * persona, y porque permiten detectar el cambio aunque la cuenta congelada
   * siga existiendo: si la vigente ya no coincide con este snapshot, alguien
   * movió la cuenta después de que la corrida se armó.
   */
  clabeLast4Snapshot: text("clabe_last4_snapshot"),

  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  payrollSnapshotCheck: check("payment_run_items_payroll_snapshot_check", sql`${table.payrollSnapshot} IS NULL OR
    (${table.itemType} = 'PAYROLL' AND jsonb_typeof(${table.payrollSnapshot}) = 'object'
      AND ${table.payrollSnapshot}->>'version' = '1'
      AND jsonb_typeof(${table.payrollSnapshot}->'receipts') = 'array') IS TRUE`),
  /**
   * El panel de una corrida pregunta "¿qué falta liquidar?" y el generador del
   * layout "¿qué partidas ya no deben viajar?". Las dos son consultas por
   * corrida y estado, no un recorrido de la tabla completa.
   */
  runSettlementIdx: index("payment_run_items_run_settlement_idx").on(
    table.paymentRunId,
    table.settlementStatus
  ),
}));

// ---------------------------------------------------------------------------
// Cuentas bancarias de payee — espejo de `supplier_bank_accounts`
// (`lib/db/schema.ts`) para el mismo control antifraude, aplicado al catálogo
// de contrapartes de gasto operativo en vez del de proveedores.
//
// El fraude que se cierra es el mismo: no es el gasto inventado, es cambiarle
// la CLABE a un payee real (el arrendador, el despacho contable) para
// redirigir un pago legítimo. Las mismas cuatro reglas aplican aquí: validar
// antes de confiar, capturar no es verificar, capturar no desplaza, y un
// cambio siempre despierta al dueño. Ver `payee-bank-account-service.ts`.
// ---------------------------------------------------------------------------

export const payeeBankAccountStatusEnum = pgEnum("payee_bank_account_status", [
  'PENDING_VERIFICATION',
  'VERIFIED',
  'REJECTED',
]);

export const payeeBankAccounts = pgTable("payee_bank_accounts", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  payeeId: uuid("payee_id").notNull().references(() => payees.id),

  /** CLABE cifrada en reposo — mismo esquema de cifrado que `supplier_bank_accounts.clabe`. */
  clabe: text("clabe").notNull(),
  /** Últimos 4 dígitos en claro: es todo lo que la UI muestra jamás. */
  clabeLast4: text("clabe_last4").notNull(),
  /** HMAC-SHA256(CLABE, DEK del tenant) — mismo propósito que en `supplier_bank_accounts`. */
  clabeFingerprint: text("clabe_fingerprint").notNull(),

  bankCode: text("bank_code").notNull(),
  bankName: text("bank_name").notNull(),

  /** Titular declarado por quien captura; el paso de verificación lo contrasta contra el CEP. */
  accountHolderName: text("account_holder_name").notNull(),

  status: payeeBankAccountStatusEnum("status").default('PENDING_VERIFICATION').notNull(),
  /** Baja lógica. Una cuenta nunca se borra: es evidencia de a quién se pagó. */
  active: boolean("active").default(true).notNull(),

  verifiedAt: timestamp("verified_at"),
  verifiedBy: text("verified_by").references(() => users.id),
  verificationMethod: text("verification_method"),
  verificationEvidenceUrl: text("verification_evidence_url"),

  rejectedAt: timestamp("rejected_at"),
  rejectedBy: text("rejected_by").references(() => users.id),
  rejectionReason: text("rejection_reason"),

  /** Quién capturó. El verificador tiene que ser alguien distinto. */
  registeredBy: text("registered_by").notNull().references(() => users.id),
  /** Cuenta vigente que ésta pretende sustituir — la traza del cambio. */
  replacesAccountId: uuid("replaces_account_id"),

  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  /** Un payee no puede tener dos cuentas verificadas y activas a la vez. */
  oneVerifiedActivePerPayee: uniqueIndex("payee_bank_accounts_one_verified_active")
    .on(table.payeeId)
    .where(sql`${table.status} = 'VERIFIED' AND ${table.active}`),
  /** Recapturar la misma CLABE de un payee no crea filas duplicadas. */
  payeeClabeUnique: uniqueIndex("payee_bank_accounts_payee_clabe_unique")
    .on(table.payeeId, table.clabeFingerprint)
    .where(sql`${table.active}`),
  companyPayeeIdx: index("payee_bank_accounts_company_payee_idx").on(
    table.companyId,
    table.payeeId,
  ),
  fingerprintIdx: index("payee_bank_accounts_fingerprint_idx").on(
    table.companyId,
    table.clabeFingerprint,
  ),
  replacesAccountFk: foreignKey({
    columns: [table.replacesAccountId],
    foreignColumns: [table.id],
    name: "payee_bank_accounts_replaces_account_id_fk",
  }),
}));

/**
 * Cuentas bancarias propias de la empresa — el lado pagador.
 *
 * El catálogo de `payee_bank_accounts` cubre a quién se le paga; aquí vive de
 * dónde sale el dinero. Hasta ahora `payment_runs.source_account` era texto
 * libre: la corrida podía afirmar una cuenta que nadie registró y el layout de
 * dispersión imprimía "SIN_CUENTA_ORIGEN" en la columna CUENTA_ORIGEN.
 *
 * El campo de identidad es el **número de cuenta** (lo que el banco y el layout
 * reconocen como origen). La CLABE en este sistema es del
 * DESTINATARIO (`CLABE_DESTINO` en el archivo). La CLABE propia es opcional,
 * solo como referencia SPEI de contexto.
 *
 * No hay flujo CEP de verificación como en payees/proveedores: son cuentas
 * propias, capturadas por ADMIN. Heredan el blindaje pasivo: número cifrado
 * en reposo con DEK del tenant, últimos 4 en claro y fingerprint para dedupe —
 * el número completo de la cuenta de la empresa no es un dato que deba salir
 * por lectura normal.
 *
 * `active` es baja lógica: una cuenta siempre es evidencia de de dónde salió
 * un pago. El selector de corridas solo muestra las activas.
 */
/**
 * Propósito de la cuenta propia: por dónde dispersa y por dónde recibe el grupo.
 * MIXTO preserva el comportamiento anterior — una cuenta sola hace ambos lados.
 */
export const accountPurposeEnum = pgEnum("account_purpose", [
  "DISPERSION",
  "RECEPCION",
  "MIXTO",
]);

export const companyBankAccounts = pgTable("company_bank_accounts", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  /** Fase 4.1 — razón social (RFC) titular de esta cuenta bancaria propia. */
  legalEntityId: uuid("legal_entity_id"),

  /** Etiqueta legible: "BBVA · Cuenta operativa", "HSBC · Fideicomiso". */
  label: text("label").notNull(),

  /** Número de cuenta — el origen real del pago — cifrado en reposo. */
  accountNumber: text("account_number").notNull(),
  /** Últimos 4 dígitos en claro: es todo lo que la UI muestra jamás. */
  accountLastFour: text("account_last_four").notNull(),
  /** HMAC-SHA256(número, DEK del tenant) — dedupe por cuenta activa. */
  accountFingerprint: text("account_fingerprint").notNull(),

  /** Código Banxico: si no viene en la CLABE se elige del catálogo. */
  bankCode: text("bank_code").notNull(),
  bankName: text("bank_name").notNull(),

  /** CLABE propia OPCIONAL (cifrada): referencia SPEI de contexto, no origen. */
  clabe: text("clabe"),
  clabeLastFour: text("clabe_last_four"),

  currency: text("currency").default("MXN").notNull(),

  /** Baja lógica. Nunca se borra: es evidencia desde dónde se dispersó. */
  active: boolean("active").default(true).notNull(),

  /**
   * DISPERSION = alimenta corridas de pago; RECEPCION = aterrizan depósitos de
   * pasarela; MIXTO = ambas. El default no es una jaula: todo preselección por
   * propósito es overridable a mano.
   */
  purpose: accountPurposeEnum("purpose").default("MIXTO").notNull(),

  /**
   * Ancla del saldo computado. `null` = cuenta sin ancla: NO tiene saldo
   * computado y cero no se inventa — es el chisme del banco que sólo la
   * persona puede capturar. Firmada: negativa es cuenta en rojo (sobregiro).
   */
  openingBalanceCents: integer("opening_balance_cents"),
  /** Fecha valor de la apertura: el saldo derivado suma desde aquí. */
  openingAsOfDate: date("opening_as_of_date"),

  registeredBy: text("registered_by").notNull().references(() => users.id),

  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  /** La misma cuenta activa de la empresa no puede duplicarse. */
  accountUnique: uniqueIndex("company_bank_accounts_active_number_unique")
    .on(table.companyId, table.accountFingerprint)
    .where(sql`${table.active}`),
  companyIdUnique: unique("company_bank_accounts_company_id_unique").on(table.companyId, table.id),
  companyIdx: index("company_bank_accounts_company_idx").on(table.companyId),
  legalEntityFk: foreignKey({
    name: "company_bank_accounts_legal_entity_fk",
    columns: [table.companyId, table.legalEntityId],
    foreignColumns: [legalEntities.companyId, legalEntities.id],
  }),
  legalEntityIdx: index("company_bank_accounts_legal_entity_idx").on(table.companyId, table.legalEntityId),
}));

// ---------------------------------------------------------------------------
// Movimientos bancarios — el estado de cuenta, importado.
//
// La conciliación de ENTRADAS ya existe por pasarela
// (`gateway_transactions` + upload de reportes Clip/agregadores); lo que
// quedaba huérfano es el lado bancario: el banco movió dinero y nadie cruza
// contra el libro interno. Con el congelado de partida + liquidación por
// partida, el cruce natural es movimientos ↔ `payment_run_items` liquidadas.
//
// Idempotencia por `fingerprint`: el mismo CSV reimportado no duplica filas —
// el hash cubre cuenta+fecha+referencia+monto, que es lo que identifica a un
// movimiento real de un reenvío.
//
// `amount_cents` va FIRMADO: negativo = salida (dispersión), positivo =
// entrada (depósito). El matching automático sugiere salidas contra partidas
// confirmadas por monto exacto y ventana de fecha; las entradas quedan
// visibles para el cruce manual contra depósitos de ventas.
// ---------------------------------------------------------------------------

export const bankTransactionMatchEnum = pgEnum("bank_transaction_match_status", [
  'UNMATCHED',
  'MATCHED',
  'IGNORED',
]);

export const bankTransactions = pgTable("bank_transactions", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  /** Cuenta de origen del catálogo (`company_bank_accounts`). */
  sourceBankAccountId: uuid("source_bank_account_id").references(() => companyBankAccounts.id),

  /** Fecha valor del movimiento, tal como el estado de cuenta la declara. */
  valueDate: date("value_date").notNull(),
  description: text("description").notNull(),
  /** Folio/referencia del banco — parte del fingerprint. */
  reference: text("reference"),
  /** Firmado: negativo = salida, positivo = entrada. */
  amountCents: integer("amount_cents").notNull(),

  /** SHA-256 de cuenta+fecha+referencia+monto — idempotencia de import. */
  fingerprint: text("fingerprint").notNull(),

  matchStatus: bankTransactionMatchEnum("match_status").default('UNMATCHED').notNull(),
  /** Partida de corrida confirmada a la que se cruzó este movimiento. */
  matchedPaymentRunItemId: uuid("matched_payment_run_item_id"),
  /**
   * Transacción de pasarela a la que se cruzó este movimiento POSITIVO
   * (depósito). Referencia lógica SIN FK — igual que
   * `matched_payment_run_item_id`: cruza tipos de match distintos y la
   * validez la garantiza la confirmación manual, no el motor.
   */
  matchedGatewayTransactionId: uuid("matched_gateway_transaction_id"),
  matchedAt: timestamp("matched_at"),
  matchedBy: text("matched_by").references(() => users.id),
  matchNotes: text("match_notes"),

  importedBy: text("imported_by").notNull().references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  /** Reimportar el mismo estado de cuenta es un no-op, no un doble libro. */
  fingerprintUnique: uniqueIndex("bank_transactions_fingerprint_unique").on(table.fingerprint),
  companyDateIdx: index("bank_transactions_company_date_idx").on(table.companyId, table.valueDate),
  accountIdx: index("bank_transactions_account_idx").on(table.sourceBankAccountId),
  /** El panel pregunta por movimientos sin cruzar de una cuenta. */
  matchStatusIdx: index("bank_transactions_match_status_idx").on(table.companyId, table.matchStatus),
  /** El matching de entradas pregunta por cruces activos de gateway. */
  gatewayMatchIdx: index("bank_transactions_gateway_match_idx")
    .on(table.matchedGatewayTransactionId)
    .where(sql`${table.matchedGatewayTransactionId} is not null`),
}));

// ---------------------------------------------------------------------------
// Payables recurrentes estimados — la obligación que existe aunque el CFDI no.
//
// La renta venció el 1° aunque el arrendador no mande factura hasta el 10:
// la CxP "no le debías" — mentira que el aging confundía con margen. La
// proyección de `recurring-contract-projection.ts` ya conocía las fechas (y
// se apaga si capturas factura) pero era sólo cálculo del calendario de
// flujo: nada registraba la obligación como partida de CxP.
//
// `recurringPayables` es el paso: una fila por (contrato, período) con el
// monto ESTIMADO (base del contrato), que vive con una tregua hasta que llega
// la factura. Ciclo de vida:
//
//   OPEN       → genera el cron/manual, sin factura todavía. Entra al aging
//                como RECURRING_ESTIMATE con canPay=false: lo estimado NO
//                viaja en corridas — el desembolso sólo sale con CFDI.
//   INVOICED   → llegó el CFDI lincado al contrato (`invoices
//                .recurring_contract_id`) en la fecha/periodo de la fila; la
//                factura REAL ya es la partida de CxP (fuente INVOICE) y la
//                estimación queda como evidencia del período.
//   CANCELLED  → contrató algo que en este período no aplica (baja de
//                servicio, pausa avisada). Nunca se borra: la marca es el
//                registro auditable de por qué un período no se pagó.
//
// Dedupe por `(contract_id, period_key)`: el cron puede correr diario y cada
// corrida es un no-op — generar una obligación no es una aventura nueva.
// ---------------------------------------------------------------------------

export const recurringPayableStatusEnum = pgEnum("recurring_payable_status", [
  'OPEN',
  'INVOICED',
  'CANCELLED',
]);

export const recurringPayables = pgTable("recurring_payables", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  contractId: uuid("contract_id").notNull().references(() => recurringContracts.id),

  /** Snapshot del contrato: sobrevive a su baja sin joins muertos. */
  supplierId: uuid("supplier_id").notNull(),
  branchId: uuid("branch_id"),
  label: text("label").notNull(),
  contractType: text("contract_type").notNull(),
  currency: text("currency").default("MXN").notNull(),

  /**
   * Llave del período: `YYYY-MM` para los mensuales o el día exacto
   * `YYYY-MM-DD` para semanal/quincenal. `periodKey` + dueDate describen el
   * mismo momento — el dueDate es el que aging califico.
   */
  periodKey: text("period_key").notNull(),
  dueDate: date("due_date").notNull(),
  /** Monto estimado en centavos — la base del contrato al generar. */
  estimatedAmountCents: integer("estimated_amount_cents").notNull(),

  status: recurringPayableStatusEnum("status").default('OPEN').notNull(),
  /** CFDI que convirtió la estimación en obligación real. */
  linkedInvoiceId: uuid("linked_invoice_id"),
  closedAt: timestamp("closed_at"),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  /** Una obligación por contrato y período — tan diario corre el cron. */
  contractPeriodUnique: uniqueIndex("recurring_payables_contract_period_unique")
    .on(table.contractId, table.periodKey),
  companyStatusIdx: index("recurring_payables_company_status_idx").on(
    table.companyId,
    table.status
  ),
  dueDateIdx: index("recurring_payables_due_date_idx").on(table.dueDate),
}));

// ---------------------------------------------------------------------------
// NOM-05: Obligaciones netas de nómina por empleado/período aprobado y
// asignaciones de pago (parcial/total) independientes del estado CFDI.
// ---------------------------------------------------------------------------

export const payrollTreasuryObligations = pgTable("payroll_treasury_obligations", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  payrollRunId: uuid("payroll_run_id").notNull(),
  payslipId: uuid("payslip_id"),
  userId: text("user_id").notNull().references(() => users.id),

  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  snapshotVersion: integer("snapshot_version").notNull(),

  netAmountCents: integer("net_amount_cents").notNull(),
  paidAmountCents: integer("paid_amount_cents").default(0).notNull(),
  remainingAmountCents: integer("remaining_amount_cents").notNull(),
  /** OPEN | PARTIALLY_PAID | PAID — totalmente independiente de cfdi_status. */
  paymentStatus: text("payment_status").default("OPEN").notNull(),

  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
  /** Una única obligación por empresa, empleado y período aprobado. */
  companyUserPeriodUnique: uniqueIndex("payroll_treasury_obligations_company_user_period_unique")
    .on(table.companyId, table.userId, table.periodStart, table.periodEnd),
  companyRunIdx: index("payroll_treasury_obligations_company_run_idx")
    .on(table.companyId, table.payrollRunId),
  amountsCheck: check(
    "payroll_treasury_obligations_amounts_check",
    sql`${table.netAmountCents} >= 0 AND ${table.paidAmountCents} >= 0 AND ${table.remainingAmountCents} >= 0 AND ${table.paidAmountCents} + ${table.remainingAmountCents} = ${table.netAmountCents}`
  ),
  statusCheck: check(
    "payroll_treasury_obligations_status_check",
    sql`${table.paymentStatus} IN ('OPEN', 'PARTIALLY_PAID', 'PAID')`
  ),
}));

export const payrollTreasuryAllocations = pgTable("payroll_treasury_allocations", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  obligationId: uuid("obligation_id")
    .notNull()
    .references(() => payrollTreasuryObligations.id, { onDelete: "cascade" }),
  paymentRunItemId: uuid("payment_run_item_id")
    .notNull()
    .references(() => paymentRunItems.id),

  amountCents: integer("amount_cents").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),

  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
  companyIdemUnique: uniqueIndex("payroll_treasury_allocations_company_idem_unique")
    .on(table.companyId, table.idempotencyKey),
  obligationItemUnique: uniqueIndex("payroll_treasury_allocations_obligation_item_unique")
    .on(table.obligationId, table.paymentRunItemId),
  amountPositiveCheck: check(
    "payroll_treasury_allocations_amount_positive_check",
    sql`${table.amountCents} > 0`
  ),
}));
