/**
 * INV-04 — Snapshots inmutables y versionados de costo y varianza de inventario
 * por sucursal y período.
 *
 * Garantías:
 * - Cada cierre congela fuentes (`sources`), líneas por ítem con unidad y costo
 *   unitario congelados (`item_lines`), totales en centavos y huella SHA-256.
 * - Solo existe un snapshot `ACTIVE` por `(company_id, branch_id, period_start, period_end)`.
 * - Reabrir marca la versión vigente como `SUPERSEDED` con actor, fecha y motivo,
 *   conservando el historial íntegro; el siguiente cierre incrementa `version`.
 * - La lectura histórica lee exclusivamente esta tabla y nunca recalcula contra
 *   `inventory_items.last_cost` ni `inventory_items.average_cost` vigentes.
 */
import {
  pgTable,
  uuid,
  text,
  date,
  integer,
  bigint,
  boolean,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";

export type InventorySnapshotStatus = "ACTIVE" | "SUPERSEDED";
export type InventorySnapshotCostingMethod = "LAST_COST" | "AVERAGE_COST";
export type InventorySnapshotCostSource =
  | "FROZEN_VALUATION"
  | "AVERAGE_COST"
  | "LAST_COST"
  | "UNCOSTED";

export interface FrozenInventorySnapshotLine {
  itemId: string;
  sku: string | null;
  name: string;
  unit: string;
  unitCostCents: number;
  costSource: InventorySnapshotCostSource;
  usageQty: number;
  usageCostCents: number;
  wasteQty: number;
  wasteCostCents: number;
  adjustmentQty: number;
  adjustmentCostCents: number;
  receivingQty: number;
  receivingCostCents: number;
  varianceQty: number;
  varianceCostCents: number;
}

export interface FrozenInventorySnapshotSources {
  movementCount: number;
  usageMovementCount: number;
  wasteMovementCount: number;
  adjustmentMovementCount: number;
  receivingMovementCount: number;
  stockCountInstanceIds: string[];
  costValuationSource: "FROZEN_MOVEMENT_VALUATION" | "ITEM_CATALOG_AT_CLOSE" | "MIXED" | "NONE";
  uncostedLineCount: number;
  usedCostFallback: boolean;
}

export const inventoryPeriodSnapshots = pgTable(
  "inventory_period_snapshots",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    version: integer("version").notNull(),
    status: text("status").$type<InventorySnapshotStatus>().notNull().default("ACTIVE"),
    costingMethod: text("costing_method")
      .$type<InventorySnapshotCostingMethod>()
      .notNull(),
    currency: text("currency").notNull().default("MXN"),
    fingerprint: text("fingerprint").notNull(),

    usageCostCents: bigint("usage_cost_cents", { mode: "number" }).notNull().default(0),
    wasteCostCents: bigint("waste_cost_cents", { mode: "number" }).notNull().default(0),
    adjustmentCostCents: bigint("adjustment_cost_cents", { mode: "number" }).notNull().default(0),
    receivingCostCents: bigint("receiving_cost_cents", { mode: "number" }).notNull().default(0),
    varianceCostCents: bigint("variance_cost_cents", { mode: "number" }).notNull().default(0),
    /** Merma sobre (consumo + merma) en puntos base (ej. 450 = 4.50%). */
    wastePercentBps: integer("waste_percent_bps").notNull().default(0),
    usedCostFallback: boolean("used_cost_fallback").notNull().default(false),

    sources: jsonb("sources").$type<FrozenInventorySnapshotSources>().notNull(),
    itemLines: jsonb("item_lines").$type<FrozenInventorySnapshotLine[]>().notNull(),

    closedBy: text("closed_by")
      .notNull()
      .references(() => users.id),
    closedAt: timestamp("closed_at", { withTimezone: true }).defaultNow().notNull(),
    closeReason: text("close_reason"),

    reopenedBy: text("reopened_by").references(() => users.id),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenReason: text("reopen_reason"),

    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    periodVersionUnique: uniqueIndex("inventory_period_snapshots_version_unique").on(
      table.companyId,
      table.branchId,
      table.periodStart,
      table.periodEnd,
      table.version,
    ),
    periodActiveUnique: uniqueIndex("inventory_period_snapshots_active_unique")
      .on(table.companyId, table.branchId, table.periodStart, table.periodEnd)
      .where(sql`${table.status} = 'ACTIVE'`),
    companyBranchPeriodIdx: index("inventory_period_snapshots_company_branch_idx").on(
      table.companyId,
      table.branchId,
      table.periodStart,
      table.periodEnd,
    ),
  }),
);
