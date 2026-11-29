/**
 * OPE-04 — Registro manual de disponibilidad de canales de delivery
 * (online/offline, motivo, actor, hora y alerta por umbral).
 *
 * No afirma control remoto de plataformas externas sin integración verificada
 * (`control_mode = 'MANUAL_REPORTED'`).
 */
import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies } from "./core";
import { users } from "./auth";

export type DeliveryChannel = "UBER_EATS" | "RAPPI" | "DIDI_FOOD" | "PROPIO" | "OTRO";
export type DeliveryAvailabilityStatus = "ONLINE" | "OFFLINE";

export const deliveryChannelAvailability = pgTable(
  "delivery_channel_availability",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
    channel: text("channel").$type<DeliveryChannel>().notNull(),
    status: text("status").$type<DeliveryAvailabilityStatus>().notNull(),
    reason: text("reason"),
    /** Siempre MANUAL_REPORTED en esta entrega; nunca afirma control remoto sin integración verificada. */
    controlMode: text("control_mode").notNull().default("MANUAL_REPORTED"),
    estimatedDowntimeMinutes: integer("estimated_downtime_minutes"),
    thresholdAlertTriggered: boolean("threshold_alert_triggered").notNull().default(false),
    alertExceptionId: uuid("alert_exception_id"),
    recordedBy: text("recorded_by")
      .notNull()
      .references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyBranchChannelIdx: index("delivery_channel_availability_idx").on(
      table.companyId,
      table.branchId,
      table.channel,
      table.recordedAt,
    ),
  }),
);
