/**
 * QSR-INV-03 (Tasks 4 & 5) — Déficits diferidos de consumo por ventas POS
 * (`inventory_consumption_shortfalls`).
 *
 * Cuando la empresa opera con `saleShortfallPolicy = 'DEFER_RECONCILE'`, una
 * venta POS nunca se pierde ni deja saldos de lote negativos: se consume el
 * stock disponible por FEFO y el faltante queda registrado como déficit OPEN
 * para conciliarse automáticamente al recibir mercancía o ajustar stock.
 */
import {
  pgTable,
  uuid,
  text,
  numeric,
  integer,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";

export type SaleShortfallPolicy = "BLOCK" | "DEFER_RECONCILE";
export type ConsumptionShortfallStatus = "OPEN" | "PARTIAL" | "RECONCILED" | "WAIVED";

export const inventoryConsumptionShortfalls = pgTable(
  "inventory_consumption_shortfalls",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    itemId: uuid("item_id").notNull(),
    unit: text("unit").notNull(),
    /** Identidad de venta (`sales_consumption_identities.id`) que originó el déficit. */
    identityId: uuid("identity_id"),
    saleRevision: integer("sale_revision"),
    shortfallQuantity: numeric("shortfall_quantity", { precision: 12, scale: 4 }).notNull(),
    remainingQuantity: numeric("remaining_quantity", { precision: 12, scale: 4 }).notNull(),
    status: text("status")
      .$type<ConsumptionShortfallStatus>()
      .notNull()
      .default("OPEN"),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyBranchStatusIdx: index("inv_shortfalls_company_branch_status_idx").on(
      table.companyId,
      table.branchId,
      table.status,
    ),
    branchItemStatusIdx: index("inv_shortfalls_branch_item_status_idx").on(
      table.branchId,
      table.itemId,
      table.status,
    ),
    identityIdx: index("inv_shortfalls_identity_idx").on(table.identityId),
  }),
);
