/**
 * CMP-01 — Historial append-only de cierre y reapertura de planes correctivos
 * (`nom035_action_plans`).
 *
 * Garantías:
 * - Cierre exige acción documentada, evidencia verificada (de la misma empresa)
 *   y verificador independiente.
 * - Reapertura exige motivo y conserva intacta toda la historia previa.
 * - El cierre del plan NO cierra automáticamente ninguna excepción canónica
 *   (y viceversa) sin verificación explícita de criterios.
 */
import {
  pgTable,
  uuid,
  text,
  integer,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { branches, companies, nom035ActionPlans } from "./core";
import { users } from "./auth";

export type CorrectivePlanEventType = "CLOSED" | "REOPENED";

export const correctivePlanEvents = pgTable(
  "corrective_plan_events",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    planId: uuid("plan_id")
      .notNull()
      .references(() => nom035ActionPlans.id, { onDelete: "cascade" }),
    eventType: text("event_type").$type<CorrectivePlanEventType>().notNull(),
    cycleNumber: integer("cycle_number").notNull().default(1),
    actionSummary: text("action_summary"),
    evidenceId: uuid("evidence_id"),
    verifiedBy: text("verified_by").references(() => users.id),
    actorId: text("actor_id")
      .notNull()
      .references(() => users.id),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    companyPlanIdx: index("corrective_plan_events_company_plan_idx").on(
      table.companyId,
      table.planId,
      table.createdAt,
    ),
  }),
);
