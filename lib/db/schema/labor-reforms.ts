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

/**
 * REF-02 — Eventos fuera de jornada y selección de descanso compensatorio.
 *
 * Política interna configurable (`legalStatus: "POLICY"`), nunca presentada como
 * obligación DOF. Registra convocatoria, sobreprecio/estatus, fecha límite de
 * selección (+30 días) y auditoría de actor.
 */
export const offHoursEvents = pgTable(
  "off_hours_events",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    userId: text("user_id").notNull(),
    eventTitle: text("event_title").notNull(),
    eventDate: text("event_date").notNull(), // YYYY-MM-DD civil
    hoursSpent: integer("hours_spent").notNull(),
    isRestDayEvent: boolean("is_rest_day_event").notNull().default(false),
    extraSurchargeRate: text("extra_surcharge_rate").notNull().default("1.0"),
    justificationByEmployer: text("justification_by_employer").notNull(),
    compensatoryRestStatus: text("compensatory_rest_status").notNull().default("PENDING_SELECTION"), // PENDING_SELECTION | SCHEDULED | TAKEN | EXPIRED
    compensatoryRestChosenDate: text("compensatory_rest_chosen_date"), // YYYY-MM-DD civil
    selectionDeadline: text("selection_deadline").notNull(), // YYYY-MM-DD (+30 días)
    legalStatus: text("legal_status").notNull().default("POLICY"),
    legalBasisNote: text("legal_basis_note").notNull(),
    createdBy: text("created_by").notNull(),
    selectedBy: text("selected_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("off_hours_events_company_branch_idx").on(table.companyId, table.branchId),
    index("off_hours_events_company_user_idx").on(table.companyId, table.userId),
    index("off_hours_events_company_status_idx").on(table.companyId, table.compensatoryRestStatus),
  ],
);

export type OffHoursEventRecord = typeof offHoursEvents.$inferSelect;
export type NewOffHoursEventRecord = typeof offHoursEvents.$inferInsert;

/**
 * REF-04 / REF-05 — Historial auditable de simulaciones y finiquitos autorizados.
 *
 * Separa estrictamente `legalTotalCents` (indemnización constitucional + prima
 * de antigüedad vigente) de `aiPremiumCents` (proyección de iniciativa pendiente),
 * y permite vincular un snapshot autorizado al flujo real de baja de forma idempotente.
 */
export const severanceSimulations = pgTable(
  "severance_simulations",
  {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    userId: text("user_id").notNull(),
    effectiveDate: text("effective_date").notNull(), // YYYY-MM-DD civil
    wageZone: text("wage_zone").notNull(), // GENERAL | ZLFN
    isAiReplacement: boolean("is_ai_replacement").notNull().default(false),
    aiPremiumPolicyEnabled: boolean("ai_premium_policy_enabled").notNull().default(false),
    legalTotalCents: integer("legal_total_cents").notNull(),
    aiPremiumCents: integer("ai_premium_cents").notNull().default(0),
    authorizedAmountCents: integer("authorized_amount_cents").notNull(),
    minimumWageDailyCents: integer("minimum_wage_daily_cents").notNull(),
    minimumWageSource: text("minimum_wage_source").notNull(),
    aiPremiumLegalStatus: text("ai_premium_legal_status").notNull().default("PENDING_INITIATIVE"),
    status: text("status").notNull().default("SIMULATED"), // SIMULATED | AUTHORIZED | LINKED_TO_TERMINATION
    inputsSnapshot: jsonb("inputs_snapshot").$type<Record<string, unknown>>().notNull(),
    breakdownSnapshot: jsonb("breakdown_snapshot").$type<Record<string, unknown>>().notNull(),
    createdBy: text("created_by").notNull(),
    authorizedBy: text("authorized_by"),
    authorizedAt: timestamp("authorized_at", { withTimezone: true }),
    terminationLinkedAt: timestamp("termination_linked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("severance_sim_company_user_idx").on(table.companyId, table.userId),
    index("severance_sim_company_status_idx").on(table.companyId, table.status),
  ],
);

export type SeveranceSimulationRecord = typeof severanceSimulations.$inferSelect;
export type NewSeveranceSimulationRecord = typeof severanceSimulations.$inferInsert;
