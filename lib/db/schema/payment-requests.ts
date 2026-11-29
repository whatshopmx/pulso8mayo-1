/**
 * FIN-04 — Solicitud de pago trazable con obligación única, aprobación y
 * ejecución independientes, saldo vivo y prevención de duplicación de deuda.
 */
import {
  pgTable,
  uuid,
  text,
  bigint,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";

export type PaymentRequestObligationType =
  | "INVOICE"
  | "EXPENSE"
  | "PAYROLL"
  | "SERVICE_ORDER"
  | "OTHER";
export type PaymentRequestApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";
export type PaymentRequestExecutionStatus = "UNPAID" | "PARTIAL" | "PAID" | "CANCELLED";

export const paymentRequests = pgTable(
  "payment_requests",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    /** Folio consecutivo auditable: `SP-[SUCURSAL|CORP]-[AÑO]-[0001]` emitido al crear la solicitud. */
    folio: text("folio"),
    obligationType: text("obligation_type")
      .$type<PaymentRequestObligationType>()
      .notNull(),
    obligationId: text("obligation_id").notNull(),
    description: text("description").notNull(),
    currency: text("currency").notNull().default("MXN"),
    totalAmountCents: bigint("total_amount_cents", { mode: "number" }).notNull(),
    paidAmountCents: bigint("paid_amount_cents", { mode: "number" }).notNull().default(0),
    remainingBalanceCents: bigint("remaining_balance_cents", { mode: "number" }).notNull(),
    approvalStatus: text("approval_status")
      .$type<PaymentRequestApprovalStatus>()
      .notNull()
      .default("PENDING"),
    executionStatus: text("execution_status")
      .$type<PaymentRequestExecutionStatus>()
      .notNull()
      .default("UNPAID"),
    paymentRunId: uuid("payment_run_id"),
    requestedBy: text("requested_by")
      .notNull()
      .references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvalReason: text("approval_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    obligationUnique: uniqueIndex("payment_requests_company_obligation_unique").on(
      table.companyId,
      table.obligationType,
      table.obligationId,
    ),
    companyStatusIdx: index("payment_requests_company_status_idx").on(
      table.companyId,
      table.approvalStatus,
      table.executionStatus,
    ),
    companyFolioUnique: uniqueIndex("payment_requests_company_folio_unique")
      .on(table.companyId, table.folio)
      .where(sql`${table.folio} IS NOT NULL`),
  }),
);
