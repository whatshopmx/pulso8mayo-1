/**
 * OPE-03.handoff — Entrega de turno con pendientes trazables (origen + responsable),
 * aceptación explícita del receptor e idempotencia ante reintentos.
 */
import {
  pgTable,
  uuid,
  text,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";

export type ShiftHandoffStatus = "PENDING_ACCEPTANCE" | "ACCEPTED" | "REJECTED";
export type ShiftHandoffItemStatus = "OPEN" | "CARRIED_OVER" | "RESOLVED";

export const shiftHandoffs = pgTable(
  "shift_handoffs",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    /** Clave idempotente de entrega (ej. branchId:YYYY-MM-DD:MORNING->EVENING). */
    handoffKey: text("handoff_key").notNull(),
    outgoingShift: text("outgoing_shift").notNull(),
    incomingShift: text("incoming_shift").notNull(),
    handedOverBy: text("handed_over_by")
      .notNull()
      .references(() => users.id),
    handedOverAt: timestamp("handed_over_at", { withTimezone: true }).defaultNow().notNull(),
    status: text("status").$type<ShiftHandoffStatus>().notNull().default("PENDING_ACCEPTANCE"),
    acceptedBy: text("accepted_by").references(() => users.id),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptanceNotes: text("acceptance_notes"),
    summaryNotes: text("summary_notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyHandoffKeyUnique: uniqueIndex("shift_handoffs_company_key_unique").on(
      table.companyId,
      table.handoffKey,
    ),
    companyBranchIdx: index("shift_handoffs_company_branch_idx").on(
      table.companyId,
      table.branchId,
      table.handedOverAt,
    ),
  }),
);

export const shiftHandoffItems = pgTable(
  "shift_handoff_items",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    handoffId: uuid("handoff_id")
      .notNull()
      .references(() => shiftHandoffs.id, { onDelete: "cascade" }),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    /** Clave determinista del pendiente dentro de la entrega (evita duplicados en reintento). */
    itemKey: text("item_key").notNull(),
    originType: text("origin_type").notNull(), // WORKFLOW | EXCEPTION | MAINTENANCE | MANUAL
    originId: text("origin_id"),
    ownerId: text("owner_id")
      .notNull()
      .references(() => users.id),
    title: text("title").notNull(),
    notes: text("notes"),
    status: text("status").$type<ShiftHandoffItemStatus>().notNull().default("OPEN"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    handoffItemKeyUnique: uniqueIndex("shift_handoff_items_handoff_key_unique").on(
      table.handoffId,
      table.itemKey,
    ),
  }),
);
