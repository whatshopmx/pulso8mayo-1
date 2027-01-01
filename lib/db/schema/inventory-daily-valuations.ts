/**
 * INV-CTL-08 — Valorización diaria del inventario por sucursal.
 *
 * Una fila por `(company_id, branch_id, valuation_date)` con el valor total de
 * los lotes `AVAILABLE` con existencia. El cron diario de snapshot la escribe
 * de forma idempotente (upsert) y `InventoryKpiService` promedia esas filas
 * para rotación y días de inventario.
 */
import {
  pgTable,
  uuid,
  date,
  bigint,
  timestamp,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";

export const inventoryDailyValuations = pgTable(
  "inventory_daily_valuations",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    valuationDate: date("valuation_date").notNull(),
    valueCents: bigint("value_cents", { mode: "number" }).notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("inventory_daily_valuations_company_branch_date_unique").on(
      table.companyId,
      table.branchId,
      table.valuationDate,
    ),
    index("inventory_daily_valuations_company_branch_date_idx").on(
      table.companyId,
      table.branchId,
      table.valuationDate,
    ),
    check("inventory_daily_valuations_value_cents_check", sql`${table.valueCents} >= 0`),
  ],
);
