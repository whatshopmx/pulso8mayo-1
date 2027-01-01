/**
 * INV-CTL-06 — Conteos cíclicos ABC.
 *
 * - `inventory_cyclic_count_configs`: una configuración por empresa con
 *   cadencias por clase ABC, ventana de lookback y tope de críticos diarios.
 * - `inventory_cyclic_count_runs`: bitácora idempotente por sucursal y fecha
 *   de negocio. La unique `(company_id, branch_id, business_date)` garantiza
 *   que el cron diario nunca cree dos conteos cíclicos el mismo día.
 */
import {
  pgTable,
  uuid,
  boolean,
  integer,
  text,
  date,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";

export const inventoryCyclicCountConfigs = pgTable(
  "inventory_cyclic_count_configs",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    enabled: boolean("enabled").notNull().default(true),
    classACadence: text("class_a_cadence").notNull().default("DAILY"),
    classBCadence: text("class_b_cadence").notNull().default("TWICE_WEEKLY"),
    classCCadence: text("class_c_cadence").notNull().default("WEEKLY"),
    lookbackDays: integer("lookback_days").notNull().default(30),
    maxDailyCritical: integer("max_daily_critical").notNull().default(10),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("inventory_cyclic_count_configs_company_unique").on(table.companyId),
    check(
      "inventory_cyclic_count_configs_class_a_cadence_check",
      sql`${table.classACadence} IN ('DAILY', 'TWICE_WEEKLY', 'WEEKLY', 'MONTHLY', 'OFF')`,
    ),
    check(
      "inventory_cyclic_count_configs_class_b_cadence_check",
      sql`${table.classBCadence} IN ('DAILY', 'TWICE_WEEKLY', 'WEEKLY', 'MONTHLY', 'OFF')`,
    ),
    check(
      "inventory_cyclic_count_configs_class_c_cadence_check",
      sql`${table.classCCadence} IN ('DAILY', 'TWICE_WEEKLY', 'WEEKLY', 'MONTHLY', 'OFF')`,
    ),
    check("inventory_cyclic_count_configs_lookback_days_check", sql`${table.lookbackDays} > 0`),
    check(
      "inventory_cyclic_count_configs_max_daily_critical_check",
      sql`${table.maxDailyCritical} > 0`,
    ),
  ],
);

export const inventoryCyclicCountRuns = pgTable(
  "inventory_cyclic_count_runs",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    businessDate: date("business_date").notNull(),
    workflowInstanceId: uuid("workflow_instance_id").notNull(),
    itemIds: jsonb("item_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("inventory_cyclic_count_runs_company_branch_date_unique").on(
      table.companyId,
      table.branchId,
      table.businessDate,
    ),
    index("inventory_cyclic_count_runs_company_branch_idx").on(
      table.companyId,
      table.branchId,
      table.businessDate,
    ),
  ],
);
