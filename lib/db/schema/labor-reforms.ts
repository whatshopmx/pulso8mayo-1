import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  jsonb,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * REF-01 — Evaluaciones persistentes de cumplimiento de Ley Silla (LFT Art. 132/133).
 *
 * Reutiliza el motor puro `LeySillaService.evaluateRoleCompliance` y conserva el
 * snapshot de entradas, resultado, fuente legal y actor por empresa/sucursal/puesto.
 */
export const leySillaAssessments = pgTable(
  "ley_silla_assessments",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    jobRole: text("job_role").notNull(),
    standingRiskType: text("standing_risk_type").notNull(), // ESTATICA | DINAMICA | PROLONGADA
    hoursStandingPerShift: integer("hours_standing_per_shift").notNull(),
    hasBackrestChair: boolean("has_backrest_chair").notNull(),
    seatLocation: text("seat_location").notNull(), // WORKSTATION | ADJACENT_ZONE | REST_ROOM
    ritPausesConfigured: boolean("rit_pauses_configured").notNull(),
    pauseIntervalMinutes: integer("pause_interval_minutes").notNull(),
    isCompliant: boolean("is_compliant").notNull(),
    riskScore: integer("risk_score").notNull(),
    status: text("status").notNull(), // COMPLIANT | NEEDS_ATTENTION | NON_COMPLIANT
    violations: jsonb("violations").$type<string[]>().notNull().default([]),
    recommendations: jsonb("recommendations").$type<string[]>().notNull().default([]),
    legalBasis: text("legal_basis").notNull(),
    evaluatedBy: text("evaluated_by").notNull(),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("ley_silla_company_branch_idx").on(table.companyId, table.branchId),
    index("ley_silla_company_evaluated_idx").on(table.companyId, table.evaluatedAt),
  ],
);

export type LeySillaAssessment = typeof leySillaAssessments.$inferSelect;
export type NewLeySillaAssessment = typeof leySillaAssessments.$inferInsert;
