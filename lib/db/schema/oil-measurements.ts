/**
 * OPE-03.aceite — Registro de mediciones de calidad de aceite (TPM / tiras / color)
 * con límite vigente congelado, recambio con responsable, acción fuera de rango e
 * historial con evidencia.
 */
import {
  pgTable,
  uuid,
  text,
  numeric,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";
import { branchEquipments } from "./equipment";

export type OilMeasurementUnit = "TPM_PERCENT" | "TEST_STRIP_LEVEL" | "COLOR_SCALE";
export type OilActionRequired = "NONE" | "REPLACE_OIL" | "DISCARD_AND_CLEAN";

export const fryerOilMeasurements = pgTable(
  "fryer_oil_measurements",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    equipmentId: uuid("equipment_id").references(() => branchEquipments.id),
    stationName: text("station_name").notNull(),
    readingValue: numeric("reading_value", { precision: 8, scale: 2 }).notNull(),
    unit: text("unit").$type<OilMeasurementUnit>().notNull().default("TPM_PERCENT"),
    maxAllowedValue: numeric("max_allowed_value", { precision: 8, scale: 2 }).notNull(),
    outOfRange: boolean("out_of_range").notNull().default(false),
    actionRequired: text("action_required").$type<OilActionRequired>().notNull().default("NONE"),
    actionExceptionId: uuid("action_exception_id"),
    oilReplaced: boolean("oil_replaced").notNull().default(false),
    replacedBy: text("replaced_by").references(() => users.id),
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    evidenceId: uuid("evidence_id"),
    evidenceUrl: text("evidence_url"),
    notes: text("notes"),
    measuredBy: text("measured_by")
      .notNull()
      .references(() => users.id),
    measuredAt: timestamp("measured_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyBranchMeasuredIdx: index("fryer_oil_measurements_company_branch_idx").on(
      table.companyId,
      table.branchId,
      table.measuredAt,
    ),
  }),
);
