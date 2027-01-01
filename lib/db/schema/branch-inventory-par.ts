/**
 * INV-05 — Parámetros PAR / min-max por sucursal e insumo (`branch_inventory_par_configs`).
 *
 * Permite configurar `min_level`, `max_level`, `par_level` y `lead_time_days`
 * específicos por sucursal sin sobrescribir los valores globales del catálogo
 * (`inventory_items`), con efecto inmediato en `InventoryReportsService.getParLevelReport`
 * y visibilidad explícita de faltantes (incluidos ítems con stock 0).
 */
import {
  pgTable,
  uuid,
  text,
  numeric,
  integer,
  jsonb,
  timestamp,
  uniqueIndex,
  check,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";

export type ParDayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type ParByDayOfWeek = Partial<Record<ParDayKey, number>>;

export const branchInventoryParConfigs = pgTable(
  "branch_inventory_par_configs",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    itemId: uuid("item_id").notNull(),
    minLevel: numeric("min_level", { precision: 12, scale: 4 }).notNull().default("0"),
    maxLevel: numeric("max_level", { precision: 12, scale: 4 }),
    parLevel: numeric("par_level", { precision: 12, scale: 4 }),
    parByDay: jsonb("par_by_day").$type<ParByDayOfWeek | null>(),
    leadTimeDays: integer("lead_time_days"),
    safetyStockQty: numeric("safety_stock_qty", { precision: 12, scale: 4 }),
    targetCoverDays: integer("target_cover_days"),
    updatedBy: text("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    targetCoverDaysCheck: check(
      "branch_inventory_par_configs_target_cover_days_check",
      sql`${table.targetCoverDays} IS NULL OR ${table.targetCoverDays} BETWEEN 1 AND 365`,
    ),
    companyBranchItemUnique: uniqueIndex("branch_inventory_par_configs_unique").on(
      table.companyId,
      table.branchId,
      table.itemId,
    ),
    companyBranchIdx: index("branch_inventory_par_configs_company_branch_idx").on(
      table.companyId,
      table.branchId,
    ),
  }),
);
