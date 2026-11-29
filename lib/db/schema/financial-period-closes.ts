/**
 * FIN-02.a — Contrato versionado de cierre financiero (`DRAFT` | `CLOSED` | `REOPENED`).
 *
 * - Solo existe un registro `CLOSED` por `(company_id, year, month)` (cerrar dos
 *   veces no duplica).
 * - Declara explícitamente `provisionality` (`FIRM` | `PROVISIONAL`) y
 *   `missing_data` (bloqueantes vs provisionales).
 * - Reabrir conserva la historia de versiones y exige motivo (10..500 chars).
 */
import {
  pgTable,
  uuid,
  integer,
  text,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./core";
import { users } from "./auth";

export type FinancialCloseState = "DRAFT" | "CLOSED" | "REOPENED";
export type FinancialCloseProvisionality = "FIRM" | "PROVISIONAL";

export interface FinancialCloseMissingItem {
  code: string;
  severity: "BLOCKING" | "PROVISIONAL";
  message: string;
}

export const financialPeriodCloseVersions = pgTable(
  "financial_period_close_versions",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    version: integer("version").notNull(),
    state: text("state").$type<FinancialCloseState>().notNull().default("DRAFT"),
    provisionality: text("provisionality")
      .$type<FinancialCloseProvisionality>()
      .notNull()
      .default("FIRM"),
    missingData: jsonb("missing_data")
      .$type<FinancialCloseMissingItem[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    closeReason: text("close_reason"),
    closedBy: text("closed_by").references(() => users.id),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    reopenReason: text("reopen_reason"),
    reopenedBy: text("reopened_by").references(() => users.id),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    snapshotPayload: jsonb("snapshot_payload").$type<Record<string, unknown> | null>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    versionUnique: uniqueIndex("financial_period_close_versions_ver_unique").on(
      table.companyId,
      table.year,
      table.month,
      table.version,
    ),
    activeClosedUnique: uniqueIndex("financial_period_close_versions_closed_unique")
      .on(table.companyId, table.year, table.month)
      .where(sql`${table.state} = 'CLOSED'`),
    companyPeriodIdx: index("financial_period_close_versions_period_idx").on(
      table.companyId,
      table.year,
      table.month,
    ),
  }),
);
