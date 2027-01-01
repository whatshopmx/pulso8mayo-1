/**
 * @deprecated This file is being modularized. Import from lib/db/schema/index.ts instead.
 * This file is kept for backward compatibility during migration.
 * All tables will be moved to domain-specific modules in lib/db/schema/
 */

import { pgTable, pgPolicy, text, timestamp, time, date, boolean, uuid, jsonb, integer, bigint, uniqueIndex, foreignKey, pgEnum, numeric, index, unique, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { AguinaldoSnapshotCabecera, AguinaldoEmpleadoSnapshot } from "../services/aguinaldo-snapshot";
import type { AppliedSaleAllocation, SaleConsumptionMovement, SaleRecipeSnapshot } from "../services/sale-consumption-contract";

// Import auth tables and enums for internal use within this file
import { account, users, session, sessions, verifications, magicLinks, roleEnum } from './schema/auth';

// Import core tables for foreign key references
import { companies, branches, legalEntities } from './schema/core';
import { branchComplianceServices } from './schema/equipment';
import { purchaseTypeEnum, costCenters, serviceOrders } from './schema/service-orders';
import { recurringContracts, paymentRunItems } from './schema/treasury';
import { accountingJournals } from './schema/accounting';
import { branchTerminals } from './schema/finance';
import { evidence as recoveryEvidence } from './schema/evidence';

// Re-export modular schema
export * from './schema/index';

// Enums
export const shiftTypeEnum = pgEnum("shift_type", ['MATUTINO', 'VESPERTINO', 'NOCTURNO', 'MIXTO']);
export const dayOfWeekEnum = pgEnum("day_of_week", ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY']);
// roleEnum is re-exported from auth.ts via schema/index.ts
// 'HIGH' existe porque 17 reglas de la librería de plantillas la declaran; sin
// ella el motor las degradaba a WARNING en silencio.
export const incidentSeverityEnum = pgEnum("incident_severity", ['CRITICAL', 'WARNING', 'FATAL', 'HIGH']);
export const incidentStatusEnum = pgEnum("incident_status", ['DETECTED', 'IN_REMEDIATION', 'AWAITING_EXTERNAL', 'CONFIRMED', 'RESOLVED', 'ESCALATED']);

// Workflow Scheduling Enums
export const scheduleFrequencyEnum = pgEnum("schedule_frequency", ['DAILY', 'WEEKLY', 'MONTHLY', 'ONCE']);
export const assignmentTypeEnum = pgEnum("assignment_type", ['ROLE', 'USER', 'AUTO', 'MANUAL']);
export const assignmentStatusEnum = pgEnum("assignment_status", ['PENDING', 'NOTIFIED', 'STARTED', 'COMPLETED', 'OVERDUE']);
export const priorityEnum = pgEnum("priority", ['LOW', 'MEDIUM', 'HIGH', 'URGENT']);
export const notificationTypeEnum = pgEnum("notification_type", ['info', 'warning', 'error', 'success']);

// M13: Ventas y POS — daily sales cut enums
export const salesCutShiftEnum = pgEnum("sales_cut_shift", ['MATUTINO', 'VESPERTINO', 'COMPLETO']);
export const salesChannelEnum = pgEnum("sales_channel", ['SALON', 'DELIVERY', 'EVENTOS', 'TOTAL']);
export const salesCutSourceEnum = pgEnum("sales_cut_source", ['UPLOAD', 'WHATSAPP', 'MANUAL_FORM']);
export const salesCutStatusEnum = pgEnum("sales_cut_status", ['VALIDATED', 'PENDING_REVIEW', 'REJECTED']);

// Note: account, users, sessions, verifications, magicLinks tables are re-exported from auth.ts
// Keeping them here would cause duplicate identifier errors

// Note: companies, branches, holidays tables are re-exported from core.ts
// These were migrated to lib/db/schema/core.ts

export const breakLogs = pgTable("break_logs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    sessionId: uuid("session_id").notNull(),
    startTime: timestamp("start_time").defaultNow().notNull(),
    endTime: timestamp("end_time"),
    durationMinutes: integer("duration_minutes"),
    type: text("type").default('STANDARD'), // STANDARD, MEAL, REST, EMERGENCY
    isCompliant: boolean("is_compliant").default(true), // Whether break meets legal requirements
    complianceNotes: text("compliance_notes"), // Notes about compliance issues
    remindedAt: timestamp("reminded_at"), // When break reminder was sent
});

export const workflowInstances = pgTable("workflow_instances", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    workflowTemplateId: text("workflow_template_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    assigneeId: text("assignee_id"), // User ID or null
    sessionId: uuid("session_id"), // Shift Session ID
    scheduleId: uuid("schedule_id"), // FK to workflow_schedules
    assignmentId: uuid("assignment_id"), // FK to workflow_assignments
    status: text("status").default('PENDING'), // PENDING, IN_PROGRESS, COMPLETED, BLOCKED
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    dueDate: timestamp("due_date"),
    priority: priorityEnum("priority").default('MEDIUM'),
    currentStepId: text("current_step_id"),
    data: jsonb("data").default(sql`'{}'::jsonb`), // Store full form state if needed
    score: integer("score"),

    // Revisión del supervisor. Dimensión separada de `status`: una ejecución
    // COMPLETED sigue siendo COMPLETED después de aprobarse. Meter APPROVED en
    // `status` rompería el filtro y el badge del historial, que sólo conocen
    // PENDING / IN_PROGRESS / COMPLETED / BLOCKED / FAILED / CANCELLED.
    reviewStatus: text("review_status"), // null = sin revisar, PENDING_REVIEW, APPROVED, REJECTED
    reviewComment: text("review_comment"),
    reviewedAt: timestamp("reviewed_at"),
    reviewedBy: text("reviewed_by"), // User ID del revisor

    // Solo extractores durables. NULL = ejecución anterior sin seguimiento.
    // Aceptar el evento no equivale a haber aplicado sus efectos.
    completionEffectsStatus: text("completion_effects_status"), // pending, processing, completed, failed

    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [pgPolicy("executive_count_instance_reader", {
    for: "select", to: "public",
    using: sql`EXISTS (SELECT 1 FROM public.branches b
        WHERE b.id = ${table.branchId}
        AND b.company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
            OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)
        AND EXISTS (SELECT 1 FROM public.workflow_templates t
            WHERE t.id = ${table.workflowTemplateId} AND t.name = 'Conteo de Inventario')`,
})]).enableRLS();

export const workflowInstanceSteps = pgTable("workflow_instance_steps", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    instanceId: uuid("instance_id").notNull(),
    stepId: text("step_id").notNull(), // Links to step in JSON template
    status: text("status").default('PENDING'), // PENDING, COMPLETED, FAILED, SKIPPED
    value: jsonb("value"), // The input value (text, number, photo URL)
    aiAnalysis: jsonb("ai_analysis"), // The result from AI verification
    evidenceUrl: text("evidence_url"), // Photo/Video proof
    comment: text("comment"),
    completedAt: timestamp("completed_at"),
    completedBy: text("completed_by"), // User ID

    // Definición del paso congelada al crear la instancia. Sin esto, la fila
    // sólo guarda la *respuesta*: la *pregunta* vivía únicamente en
    // `workflow_templates.steps`, así que editar la plantilla reescribía el
    // pasado de una revisión ya firmada, y los pasos dinámicos (conteo de
    // inventario, `metadata.dynamicSource`) quedaban sin título recuperable —
    // se resuelven en memoria al arrancar y nunca se persistían.
    //
    // Nullable a propósito: el backfill es incremental y el resolver sabe caer
    // a la plantilla mientras estas columnas estén vacías.
    stepOrder: integer("step_order"),
    title: text("title"),
    type: text("type"),
    definition: jsonb("definition"), // WorkflowStep completo (unit, options, validation)
});

/**
 * Outbox de entrega de efectos de terminación de workflows (C28).
 *
 * Persiste la intención de publicar `workflow/instance.completed` junto con la
 * transición a COMPLETED (misma transacción), así que un fallo entre commit y
 * envío no pierde el evento. Una fila por instancia (instanceId único).
 * Un consumidor durable (workflow-completion-recovery) publica el evento y
 * marca la fila delivered/failed con reintentos.
 */
export const workflowCompletionOutbox = pgTable("workflow_completion_outbox", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    instanceId: uuid("instance_id").notNull().unique().references(() => workflowInstances.id),
    intent: text("intent").notNull(), // 'workflow/instance.completed'
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    status: text("status").notNull().default('pending'), // pending, delivered, failed
    attempts: integer("attempts").notNull().default(0),
    generation: integer("generation").notNull().default(0),
    completedExtractors: jsonb("completed_extractors").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    lastError: text("last_error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at"),
    processedAt: timestamp("processed_at"),
}, (table) => [
    index("workflow_completion_outbox_status_idx").on(table.status, table.createdAt),
    index("workflow_completion_outbox_instance_idx").on(table.instanceId),
]);

export const workflowTemplates = pgTable("workflow_templates", {
    id: text("id").$defaultFn(() => crypto.randomUUID()).primaryKey().notNull(),
    companyId: uuid("company_id"), // Optional for global system templates
    branchId: uuid("branch_id"), // Optional, if template is branch-specific
    name: text("name"),
    description: text("description"),
    steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`), // Stores the form builder elements
    category: text("category").default('GENERAL'),

    // 'company' = playbook corporativo publicable a N sucursales (ver
    // lib/db/schema/playbooks.ts); 'branch' = plantilla local (default legacy).
    scope: text("scope").default('branch').notNull(),

    // Compliance Metadata
    complianceType: text("compliance_type"), // 'NOM-251', 'NOM-035', 'LABOR'
    regulationSection: text("regulation_section"),
    requiredFrequency: text("required_frequency"), // 'DAILY', 'WEEKLY'
    isCritical: boolean("is_critical").default(false),

  active: boolean("active").default(true),

  // Legacy columns (preserved from older schema versions)
  jsonSchema: jsonb("json_schema"), // Legacy
  originalTemplateId: text("original_template_id"), // Legacy
  title: text("title"), // Legacy
  isCustom: boolean("is_custom").default(false), // Legacy

  // Advanced Configuration (per TEMPLATE_SCHEMA.md)
  version: integer("version").default(1),
  duracionEstimada: text("duracion_estimada"),
  tags: jsonb("tags").default(sql`'[]'::jsonb`),
  aiConfig: jsonb("ai_config"),
  complianceConfig: jsonb("compliance_config"),
  completionActions: jsonb("completion_actions").default(sql`'[]'::jsonb`),

  // Normas que declara cumplir la plantilla (ej. ["NOM-251", "NOM-035"]).
  // No es derivable de complianceConfig, que solo guarda una norma principal.
  cumplimientoNormativo: jsonb("cumplimiento_normativo").default(sql`'[]'::jsonb`),

  // Reminder configuration - intervals in minutes before due date
  // Default: [1440, 60, 30] = 24h, 1h, 30min
  reminderIntervals: jsonb("reminder_intervals").default(sql`'[1440, 60, 30]'::jsonb`),

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [pgPolicy("executive_template_catalog_reader", {
    for: "select", to: "public",
    using: sql`nullif(current_setting('app.current_company_id', true), '') IS NOT NULL
        AND (${table.companyId} IS NULL
            OR ${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid)
        AND (${table.branchId} IS NULL OR EXISTS (SELECT 1 FROM public.branches b
            WHERE b.id = ${table.branchId}
            AND b.company_id = nullif(current_setting('app.current_company_id', true), '')::uuid))
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
            OR ${table.branchId} IS NULL
            OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`,
})]).enableRLS();

export const workflowSchedules = pgTable("workflow_schedules", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    templateId: text("template_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    // Assignment Configuration
    assignmentType: assignmentTypeEnum("assignment_type").notNull().default('AUTO'),
    assignedRole: roleEnum("assigned_role"), // 'GERENTE', 'SUPERVISOR', 'EMPLEADO'
    assignedUserId: text("assigned_user_id"), // Specific user ID

    // Configuración real del editor: el usuario elige varios roles y turnos.
    // Las columnas escalares de arriba se conservan y siguen recibiendo el
    // primer elemento porque el motor de ejecución y el cron las leen (AD-7).
    assignedRoles: jsonb("assigned_roles").default(sql`'[]'::jsonb`),
    assignedShifts: jsonb("assigned_shifts").default(sql`'[]'::jsonb`),

    // Scheduling Configuration
    frequency: scheduleFrequencyEnum("frequency").notNull(),
    dayOfWeek: integer("day_of_week"), // 0-6 (Sunday-Saturday) for WEEKLY
    daysOfWeek: jsonb("days_of_week").default(sql`'[]'::jsonb`), // ["monday", ...] — ídem AD-7
    dayOfMonth: integer("day_of_month"), // 1-31 for MONTHLY
    timeOfDay: text("time_of_day"), // HH:MM format (e.g., "08:00")

    // Recurrence Settings
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"), // null = indefinite
    isActive: boolean("is_active").default(true),

    // Metadata
    title: text("title").notNull(),
    description: text("description"),
    priority: priorityEnum("priority").default('MEDIUM'),

    // Tracking
    lastExecutedAt: timestamp("last_executed_at"),
    nextExecutionAt: timestamp("next_execution_at"),
    executionCount: integer("execution_count").default(0),

    // Audit
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const eventTriggers = pgTable("event_triggers", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    templateId: text("template_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    // Trigger Configuration
    eventName: text("event_name").notNull(), // 'INVENTORY_LOW', 'SHIFT_ENDED'
    conditions: jsonb("conditions"), // Configuration for the event

    isActive: boolean("is_active").default(true),

    // Audit
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const workflowAssignments = pgTable("workflow_assignments", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    instanceId: uuid("instance_id").notNull(), // FK to workflow_instances
    scheduleId: uuid("schedule_id"), // FK to workflow_schedules (null if manual)

    assignedTo: text("assigned_to").notNull(), // User ID
    assignedBy: text("assigned_by"), // User ID who assigned (null if auto)
    assignmentType: assignmentTypeEnum("assignment_type").notNull(),

    // Status
    status: assignmentStatusEnum("status").default('PENDING'),
    notifiedAt: timestamp("notified_at"),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),

    // Due Date
    dueDate: timestamp("due_date"),
    isOverdue: boolean("is_overdue").default(false),

  // Metadata
  priority: priorityEnum("priority").default('MEDIUM'),
  notes: text("notes"),

  // Reminder tracking for staggered reminders (24h, 1h, 30min)
  remindersSent: jsonb("reminders_sent").default(sql`'[]'::jsonb`), // Array of {type: '24h'|'1h'|'30min', sentAt: ISO string}

  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const incidents = pgTable("incidents", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    instanceId: uuid("instance_id").notNull(), // Workflow instance ID
    stepId: text("step_id").notNull(),
    branchId: uuid("branch_id").notNull(), // Branch where incident occurred
    severity: incidentSeverityEnum("severity").notNull(),
    status: incidentStatusEnum("status").default('DETECTED'),
    title: text("title").notNull(),
    description: text("description"),
    detectedBy: text("detected_by"), // User ID who triggered the incident
    initialValue: jsonb("initial_value"),
    targetValue: jsonb("target_value"),
    photoUrl: text("photo_url"),
    metadata: jsonb("metadata"), // Additional context (rule, conditions, etc.)
    remediationProtocol: jsonb("remediation_protocol"), // Self-fix steps
    escalationChain: jsonb("escalation_chain"), // Escalation levels
    currentAttempt: integer("current_attempt").default(0),
    maxAttempts: integer("max_attempts").default(1),
    resolution: text("resolution"), // Resolution notes
    resolutionType: text("resolution_type"),
    resolvedBy: text("resolved_by"), // User ID who resolved
    resolvedAt: timestamp("resolved_at"),
    // Plantilla (workflow_templates) cuya logic rule disparó este incidente.
    // No implica que sea un playbook publicado (scope='company') — eso lo
    // decide la UI al mostrarlo, ver PlaybookService. Nullable: incidentes
    // creados fuera del logic-rule engine (ej. cold-chain en receiving) no
    // tienen una plantilla que "aplica" en el sentido de playbook.
    sourcePlaybookId: text("source_playbook_id").references(() => workflowTemplates.id),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const remediationActionStatusEnum = pgEnum("remediation_action_status", ['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED']);

export const remediationActions = pgTable("remediation_actions", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  incidentId: uuid("incident_id").notNull().references(() => incidents.id),
  serviceConfigId: uuid("service_config_id").references(() => branchComplianceServices.id),
  branchId: uuid("branch_id").notNull(),
  companyId: uuid("company_id").notNull(),

  actionType: text("action_type").notNull(), // 'SCHEDULE_COMPLIANCE_SERVICE'
  serviceType: text("service_type").notNull(), // 'FUMIGATION'
  workflowTemplateId: text("workflow_template_id"),

  status: remediationActionStatusEnum("status").default('PENDING'),

  confirmedBy: text("confirmed_by"),
  confirmedAt: timestamp("confirmed_at"),
  scheduledDate: timestamp("scheduled_date"),

  scheduleId: uuid("schedule_id"),
  workflowInstanceId: uuid("workflow_instance_id"),

  completedAt: timestamp("completed_at"),
  result: text("result"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Production / Batch Cooking
export const productionOrderStatusEnum = pgEnum("production_order_status", ['PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);

export const productionOrders = pgTable("production_orders", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    recipeId: uuid("recipe_id").notNull(),
    plannedQuantity: integer("planned_quantity").notNull(),
    unit: text("unit").notNull().default("PORTION"),
    plannedDate: timestamp("planned_date").notNull(),
    status: productionOrderStatusEnum("status").default('PLANNED').notNull(),
    notes: text("notes"),

    /**
     * Task 6 (loteprod §6.2): la Hoja de Producción Diaria. Las cuatro columnas
     * que el manual pide y la orden no tenía — estación, turno, responsable y
     * hora límite — más quién cerró la línea.
     *
     * Todas nullable: la orden suelta que ya existía (fecha + cantidad) sigue
     * siendo válida y cae en el grupo "Sin estación" de la hoja.
     *
     * `station` es TEXTO LIBRE, no enum: cada cocina nombra sus estaciones
     * distinto ("Parrilla", "Prep station", "Plancha 2"). El agrupado normaliza
     * acentos y mayúsculas en `lib/inventory/prep-list.ts`, que es donde vive el
     * criterio; la columna guarda la forma capturada.
     *
     * `deadlineTime` es `time` SIN fecha ni zona a propósito: es una hora de
     * pared ("09:30") que se compara contra los minutos del día en la zona de la
     * sucursal. Un timestamp obligaría a elegir un huso al escribirla y volvería
     * a abrir el problema de reloj que ya costó caro en Task 5.
     */
    station: text("station"),
    shift: shiftTypeEnum("shift"),
    responsibleUserId: text("responsible_user_id"),
    deadlineTime: time("deadline_time"),
    completedBy: text("completed_by"),

    createdBy: text("created_by"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    // Task 6: la hoja del día se pide siempre por (empresa, sucursal, fecha).
    // Sin este índice cada apertura de la pestaña escanea todas las órdenes
    // históricas de la sucursal.
    productionOrdersPrepListIdx: index("production_orders_prep_list_idx")
        .on(table.companyId, table.branchId, table.plannedDate),
}));

export const productionResults = pgTable("production_results", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    orderId: uuid("order_id"), // Optional FK to productionOrders
    recipeId: uuid("recipe_id").notNull(),

    /** Instancia de workflow que originó la producción. Null = captura manual (A9). */
    workflowInstanceId: uuid("workflow_instance_id"),

    producedQuantity: integer("produced_quantity").notNull(),
    unit: text("unit").notNull().default("PORTION"),
    /**
     * Task 4 (loteprod §6.4): fin de la ventana de retención en línea, derivado de
     * `recipes.holdTimeMinutes` al registrar la producción. Null = la receta no
     * define hold time (la mayoría hoy) — el ciclo de vencimiento simplemente no
     * la considera.
     */
    expiresAt: timestamp("expires_at"),
    ingredientCost: integer("ingredient_cost").default(0), // Sum of consumed ingredients in cents
    /** PROD-01.a: lote de producto terminado creado atómicamente por este resultado. */
    finishedBatchId: uuid("finished_batch_id"),

    /**
     * Task 5 (loteprod §6.4). Ciclo de vencimiento en línea sobre el `expiresAt`
     * que dejó Task 4:
     *  - `holdAlertNotifiedAt`: sello del cron al avisar al turno. Es la
     *    idempotencia de la notificación (claim atómico con UPDATE ... WHERE
     *    hold_alert_notified_at IS NULL RETURNING); sin él, el cron re-notifica
     *    la misma tanda en cada corrida.
     *  - `discardedAt/Quantity/By`: cierre de la tanda. Cantidad 0 es legítima
     *    ("venció en el sistema pero se vendió") y por eso el cierre no se
     *    infiere de la existencia de la merma.
     */
    holdAlertNotifiedAt: timestamp("hold_alert_notified_at"),
    discardedAt: timestamp("discarded_at"),
    discardedQuantity: numeric("discarded_quantity", { precision: 12, scale: 4 }),
    discardedBy: text("discarded_by"),

    notes: text("notes"),
    recordedBy: text("recorded_by").notNull(),
    productionDate: timestamp("production_date").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    // Idempotencia (A9, cierra AD-4): sustituye al `notes LIKE '%instance:X%'`,
    // que era un check-then-insert no atómico. La clave lleva la receta porque
    // una misma instancia produce una fila por cada receta capturada.
    // Parcial: la captura manual (sin instancia) sí puede repetirse.
    productionResultInstanceRecipeUnique: uniqueIndex("production_results_instance_recipe_unique")
        .on(table.workflowInstanceId, table.recipeId)
        .where(sql`${table.workflowInstanceId} IS NOT NULL`),
    // Task 5: el cron barre cada 15 min buscando tandas vencidas sin cerrar.
    // Parcial para que el índice sólo cargue lo que está vivo en línea.
    productionResultsHoldPendingIdx: index("production_results_hold_pending_idx")
        .on(table.expiresAt)
        .where(sql`${table.expiresAt} IS NOT NULL AND ${table.discardedAt} IS NULL`),
    // PROD-01.a: vínculo 1:1 entre el resultado de producción y el lote terminado.
    productionResultsFinishedBatchUnique: uniqueIndex("production_results_finished_batch_unique")
        .on(table.finishedBatchId)
        .where(sql`${table.finishedBatchId} IS NOT NULL`),
}));

export const productionIngredients = pgTable("production_ingredients", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    resultId: uuid("result_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id"),
    // A7b: `numeric(12,4)` como los lotes (migración `0051`). En `integer` una
    // línea de receta fraccionaria —0.35 kg de queso— no se redondeaba: Postgres
    // rechazaba el insert y se caía la producción entera.
    expectedQuantity: numeric("expected_quantity", { precision: 12, scale: 4 }).notNull(),
    actualQuantity: numeric("actual_quantity", { precision: 12, scale: 4 }).notNull(),
    unit: text("unit").notNull(),
    unitCost: integer("unit_cost"), // In cents
    totalCost: integer("total_cost"), // In cents
    yieldPercent: integer("yield_percent").default(100),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Note: magicLinks, users, sessions, verifications tables re-exported from auth.ts

// Plantillas de turnos recurrentes
export const shiftTemplates = pgTable("shift_templates", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    name: text("name").notNull(),                    // "Turno Mañana Cocina"
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id"),                      // null = toda la empresa
    
    // Configuración del turno
    role: text("role").notNull(),                     // "COCINERO"
    startTime: text("start_time").notNull(),          // "07:00"
    endTime: text("end_time").notNull(),              // "15:00"
    
    // Días de la semana (array de enteros: 0=domingo, 1=lunes, ..., 6=sábado)
    daysOfWeek: integer("days_of_week").array(),      // [1, 3, 5] = Lun, Mié, Vie
    
    // Vigencia de la plantilla
    validFrom: text("valid_from").notNull(),          // "2026-03-17"
    validUntil: text("valid_until"),                  // null = indefinido
    
    // Metadata
    createdBy: text("created_by").notNull(),
    isActive: boolean("is_active").default(true),
    
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

// Turnos planificados (instancias concretas para fechas específicas)
export const plannedShifts = pgTable("planned_shifts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    userId: text("user_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    // Fecha específica del turno
    shiftDate: text("shift_date").notNull(),          // "2026-03-17"
    startTime: text("start_time").notNull(),          // "07:00"
    endTime: text("end_time").notNull(),              // "15:00"

    // Origen del turno
    templateId: uuid("template_id"),                  // null = creado manualmente
    workflowTemplateId: text("workflow_template_id"), // Workflow asociado al turno (FK a workflow_templates.id)
    role: text("role").notNull(),

    // Estado
    status: text("status").default("DRAFT"),          // DRAFT, PUBLISHED, CANCELLED
    notes: text("notes"),

    // Auditoría
    createdBy: text("created_by"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
    // Índice único para prevenir turnos duplicados para el mismo usuario en la misma fecha/hora
    uniqueShift: uniqueIndex("unique_shift").on(
        table.userId,
        table.shiftDate,
        table.startTime
    ),
}));

// Legacy: Shift assignments (preserved from older schema version)
export const shiftAssignments = pgTable("shift_assignments", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    dayOfWeek: integer("day_of_week"),
    specificDate: text("specific_date"),
    shiftName: text("shift_name"),
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    createdAt: timestamp("created_at").defaultNow(),
});

// Legacy: Schedule configs (preserved from older schema version)
export const scheduleConfigs = pgTable("schedule_configs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    branchId: uuid("branch_id").notNull(),
    templateId: text("template_id").notNull(),
    cronExpression: text("cron_expression").notNull(),
    targetRoles: text("target_roles").array().notNull(),
    enabled: boolean("enabled").default(true),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

// Sesiones reales de trabajo (cuando el empleado hace check-in/out)
export const shiftSessions = pgTable("shift_sessions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    plannedShiftId: uuid("planned_shift_id"),         // Referencia al turno planificado
    userId: text("user_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    // Estado de la sesión
    status: text("status").default("PENDING"),        // PENDING, ACTIVE, COMPLETED, NO_SHOW, CANCELLED

    // Tiempos reales
    scheduledStartTime: text("scheduled_start_time"), // "07:00" - hora planificada
    scheduledEndTime: text("scheduled_end_time"),     // "15:00" - hora planificada
    checkInTime: timestamp("check_in_time"),          // Timestamp real del check-in
    checkOutTime: timestamp("check_out_time"),        // Timestamp real del check-out

    // Tiempo trabajado
    totalBreakMinutes: integer("total_break_minutes").default(0),
    totalWorkMinutes: integer("total_work_minutes").default(0),
    overtimeMinutes: integer("overtime_minutes").default(0),

    // Geolocalización del check-in/out
    checkInGeolocation: jsonb("check_in_geolocation"), // { latitude, longitude, accuracy, timestamp }
    checkOutGeolocation: jsonb("check_out_geolocation"),

    // Banderas de cumplimiento
    complianceFlags: jsonb("compliance_flags"),       // { lateCheckIn: true, earlyCheckOut: false, missedBreak: false }
    
    // Discrepancias y aprobaciones
    lateMinutes: integer("late_minutes").default(0),  // Minutos de retraso
    earlyDepartureMinutes: integer("early_departure_minutes").default(0), // Minutos de salida temprana
    requiresApproval: boolean("requires_approval").default(false), // Si requiere aprobación del manager
    approvedBy: text("approved_by"),                   // User ID del manager que aprobó
    approvedAt: timestamp("approved_at"),              // Cuando fue aprobado
    rejectionReason: text("rejection_reason"),         // Razón del rechazo
    breakReminderSent: boolean("break_reminder_sent").default(false), // Si se envió recordatorio de break

    notes: text("notes"),
    startedAt: timestamp("started_at").defaultNow().notNull(),
    endedAt: timestamp("ended_at"),
});

// Shift Change Requests (Intercambio de turnos entre empleados)
export const shiftChangeRequestStatusEnum = pgEnum("shift_change_request_status", ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

export const shiftChangeRequests = pgTable("shift_change_requests", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    // Request details
    requestedBy: text("requested_by").notNull(), // User ID who initiated the request
    requestedShiftId: uuid("requested_shift_id").notNull(), // FK to planned_shifts (the shift they want to give away)
    targetShiftId: uuid("target_shift_id"), // FK to planned_shifts (the shift they want in return, null if just giving away)

    // Counterparty
    counterpartyId: text("counterparty_id").notNull(), // User ID of the other employee
    counterpartyShiftId: uuid("counterparty_shift_id"), // FK to planned_shifts (shift being swapped)

    // Reason and notes
    reason: text("reason").notNull(),
    notes: text("notes"),

    // Approval chain
    status: shiftChangeRequestStatusEnum("status").default('PENDING').notNull(),
    approvedBy: text("approved_by"), // Manager who approved
    approvedAt: timestamp("approved_at"),
    rejectedBy: text("rejected_by"), // Manager who rejected
    rejectedAt: timestamp("rejected_at"),
    rejectionReason: text("rejection_reason"),

    // Counterparty response
    counterpartyAccepted: boolean("counterparty_accepted"), // null = not responded yet
    counterpartyResponseAt: timestamp("counterparty_response_at"),

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Employee Documents (Expediente Laboral)
export const documentTypeEnum = pgEnum("document_type", [
    'CONTRACT', 'ID', 'PROOF_OF_ADDRESS', 'TAX_ID', 'BANK_INFO',
    'CERTIFICATE', 'TRAINING', 'MEDICAL_EXAM', 'PERMIT', 'OTHER'
]);
export const documentStatusEnum = pgEnum("document_status", ['PENDING', 'VALIDATED', 'EXPIRED', 'REJECTED']);

export const employeeDocuments = pgTable("employee_documents", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id"),

    // Document details
    documentType: documentTypeEnum("document_type").notNull(),
    documentName: text("document_name").notNull(),
    documentUrl: text("document_url").notNull(), // Cloudflare R2 or S3 URL
    fileKey: text("file_key"), // Storage key for deletion
    
    // Metadata
    fileSize: integer("file_size"), // In bytes
    mimeType: text("mime_type"),
    uploadedBy: text("uploaded_by").notNull(), // User ID who uploaded

    // Validity tracking
    issueDate: timestamp("issue_date"),
    expirationDate: timestamp("expiration_date"), // null = no expiration
    isValid: boolean("is_valid").default(true),

    // Validation
    status: documentStatusEnum("status").default('PENDING').notNull(),
    validatedBy: text("validated_by"), // User ID who validated
    validatedAt: timestamp("validated_at"),
    rejectionReason: text("rejection_reason"),
    notes: text("notes"),

    // Compliance tracking
    isRequired: boolean("is_required").default(false), // If this document is mandatory
    complianceNotes: text("compliance_notes"), // Notes for audits

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Shift Approvals (for overtime, schedule changes, etc.)
export const shiftApprovalTypeEnum = pgEnum("shift_approval_type", [
    'OVERTIME', 'SCHEDULE_CHANGE', 'TIME_OFF', 'SHIFT_SWAP', 'EARLY_DEPARTURE'
]);
export const shiftApprovalStatusEnum = pgEnum("shift_approval_status", ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED']);

export const shiftApprovals = pgTable("shift_approvals", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    // Approval details
    approvalType: shiftApprovalTypeEnum("approval_type").notNull(),
    requestedBy: text("requested_by").notNull(), // User ID requesting approval
    requestedFor: text("requested_for").notNull(), // User ID the approval is for (employee)
    
    // Related entities
    shiftSessionId: uuid("shift_session_id"), // FK to shift_sessions
    plannedShiftId: uuid("planned_shift_id"), // FK to planned_shifts
    
    // Request details
    title: text("title").notNull(),
    description: text("description"),
    reason: text("reason"),
    
    // Time/details being approved
    startTime: timestamp("start_time"),
    endTime: timestamp("end_time"),
    durationMinutes: integer("duration_minutes"),
    overtimeMinutes: integer("overtime_minutes"),
    extraData: jsonb("extra_data"), // Additional context
    
    // Approval workflow
    status: shiftApprovalStatusEnum("status").default('PENDING').notNull(),
    approvedBy: text("approved_by"), // Manager who approved/rejected
    approvedAt: timestamp("approved_at"),
    rejectionReason: text("rejection_reason"),
    
    // Notifications
    notifiedAt: timestamp("notified_at"),
    reminderSent: boolean("reminder_sent").default(false),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Inventory System Definitions

// Break Compliance Rules (for Mexican labor law)
export const breakComplianceRules = pgTable("break_compliance_rules", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    
    // Rule configuration
    ruleName: text("rule_name").notNull(),
    description: text("description"),
    
    // Break requirements
    minBreakDuration: integer("min_break_duration").default(30), // Minimum break in minutes
    maxContinuousWork: integer("max_continuous_work").default(300), // Max work before break (in minutes)
    mealBreakRequired: boolean("meal_break_required").default(true), // If meal break is mandatory
    mealBreakMinDuration: integer("meal_break_min_duration").default(30), // Meal break minimum duration
    
    // Work hours limits
    maxDailyHours: integer("max_daily_hours").default(8),
    maxWeeklyHours: integer("max_weekly_hours").default(48),
    minRestBetweenShifts: integer("min_rest_between_shifts").default(12), // Hours between shifts
    
    // Tolerance settings
    lateTolerance: integer("late_tolerance").default(10), // Minutes of tolerance for late arrivals
    earlyDepartureTolerance: integer("early_departure_tolerance").default(10), // Minutes tolerance for early departure
    
    // Alerts
    enableBreakReminders: boolean("enable_break_reminders").default(true),
    reminderInterval: integer("reminder_interval").default(120), // Remind every X minutes
    enableOvertimeAlerts: boolean("enable_overtime_alerts").default(true),
    overtimeAlertThreshold: integer("overtime_alert_threshold").default(30), // Alert after X minutes overtime
    
    // Status
    isActive: boolean("is_active").default(true),
    
    // Ley Silla (STPS 2025/2026 Compliance)
    requiresBackrestChair: boolean("requires_backrest_chair").default(true),
    standingRiskLevel: text("standing_risk_level").default('PROLONGADA'), // ESTATICA, DINAMICA, PROLONGADA
    restAreaLocation: text("rest_area_location").default('WORKSTATION'), // WORKSTATION, ADJACENT_ZONE, REST_ROOM
    ritPauseIntervalMinutes: integer("rit_pause_interval_minutes").default(120), // Pausas en RIT (minutos)

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Break Reminders Log
export const breakReminderLogs = pgTable("break_reminder_logs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    sessionId: uuid("session_id").notNull(), // FK to shift_sessions
    userId: text("user_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    
    // Reminder details
    reminderType: text("reminder_type").notNull(), // BREAK_DUE, BREAK_OVERDUE, MEAL_BREAK
    message: text("message").notNull(),
    channel: text("channel").notNull(), // WHATSAPP, IN_APP, EMAIL
    
    // Timing
    triggeredAt: timestamp("triggered_at").defaultNow().notNull(),
    sentAt: timestamp("sent_at"),
    
    // Response
    acknowledged: boolean("acknowledged").default(false),
    acknowledgedAt: timestamp("acknowledged_at"),
    
    // Metadata
    metadata: jsonb("metadata"),
});


export const inventoryTransactionTypeEnum = pgEnum("inventory_transaction_type", ['RECEIVING', 'USAGE', 'ADJUSTMENT', 'TRANSFER', 'WASTE', 'RETURN']);
export const inventoryBatchStatusEnum = pgEnum("inventory_batch_status", ['AVAILABLE', 'RESERVED', 'EXPIRED', 'QUARANTINED', 'DEPLETED']);
export const inventoryTransferStatusEnum = pgEnum("inventory_transfer_status", ['PENDING', 'APPROVED', 'REJECTED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED']);
export const storageLocationTypeEnum = pgEnum("storage_location_type", ['DRY_STORAGE', 'REFRIGERATOR', 'FREEZER', 'BAR', 'KITCHEN', 'PRODUCTION', 'PACKAGING', 'OTHER']);
export const storageLocationOrgTypeEnum = pgEnum("storage_location_org_type", ['CENTRAL', 'BRANCH', 'VIRTUAL', 'TRANSIT']);
// Tipo de almacenamiento del ítem (manual loteprod.md §5.2): dirige el rango de
// temperatura exigido en recepción. NULL = sin clasificar (conserva regla legacy > 4°C).
export const itemStorageTypeEnum = pgEnum("item_storage_type", ['DRY', 'REFRIGERATED', 'FROZEN']);

/**
 * Forma de pago acordada con el proveedor, alineada al catálogo c_FormaPago del
 * SAT (etiquetas y códigos en `lib/inventory/supplier-payment.ts`):
 * TRANSFER 03 · CASH 01 · CHECK 02 · CREDIT_CARD 04 · DEBIT_CARD 28 · OTHER 99.
 *
 * Distinto de "días de crédito", que es CUÁNDO se paga (y en lenguaje CFDI,
 * PUE vs PPD); esto es CON QUÉ se paga.
 */
export const supplierPaymentMethodEnum = pgEnum("supplier_payment_method", [
    'TRANSFER', 'CASH', 'CHECK', 'CREDIT_CARD', 'DEBIT_CARD', 'OTHER'
]);

export const suppliers = pgTable("suppliers", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    name: text("name").notNull(),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    address: text("address"),
    taxId: text("tax_id"),
    active: boolean("active").default(true),
    matchTolerancePercent: integer("match_tolerance_percent").default(5), // Tolerance for 3-way match
    /**
     * Forma de pago acordada. Enum PROPIO y no el `payment_method` de nómina:
     * ése tiene PAYROLL_CARD (tarjeta de nómina), que a un proveedor no le
     * aplica, y crecerlo por proveedores contaminaría el catálogo de empleados.
     * Los valores mapean al catálogo c_FormaPago del SAT para poder conciliar
     * contra el CFDI recibido (ver `SUPPLIER_PAYMENT_METHODS`).
     * Null = sin especificar: no se asume transferencia por los proveedores ya
     * capturados.
     */
    paymentMethod: supplierPaymentMethodEnum("payment_method"),
    /**
     * Días de crédito acordados. 0 = contado.
     * De aquí sale el vencimiento de cada factura recibida (M15 → M16): sin
     * este dato no había forma de saber cuándo se debe pagar un CFDI.
     */
    paymentTermsDays: integer("payment_terms_days").default(0).notNull(),
    /** Contraparte (payee) vinculada para agrupar CxP y cruzar facturas. */
    payeeId: uuid("payee_id").references(() => payees.id),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

// ---------------------------------------------------------------------------
// Cuentas bancarias de proveedor — paso 2 de
// `docs/plan-cuentas-por-pagar-reconciliado.md`.
//
// El fraude que este módulo existe para detener no es la factura falsa: es
// cambiarle la CLABE a un proveedor real. La defensa es que la cuenta a la que
// se paga sea un registro con ciclo de vida propio —capturada por alguien,
// verificada por alguien MÁS, y congelada en el lote al cerrarse— en vez de un
// campo editable dentro del proveedor.
//
// De ahí las tres reglas que el esquema impone por sí solo:
//
//   1. Una CLABE nunca nace confiable: `status` arranca en
//      PENDING_VERIFICATION y solo el paso 3 (CEP de Banxico) la mueve.
//   2. Un proveedor tiene **a lo más una** cuenta verificada y activa a la vez
//      (índice único parcial). Capturar una nueva no desplaza a la vigente:
//      conviven hasta que la nueva se verifica, así que un atacante que solo
//      logra capturar no logra redirigir el pago.
//   3. Quién capturó queda en `registeredBy` para que verificar pueda exigir
//      una persona distinta (separación de funciones, paso 3).
// ---------------------------------------------------------------------------

export const supplierBankAccountStatusEnum = pgEnum("supplier_bank_account_status", [
    'PENDING_VERIFICATION',
    'VERIFIED',
    'REJECTED',
]);

export const supplierBankAccounts = pgTable("supplier_bank_accounts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),

    /**
     * CLABE cifrada en reposo (`enc::<base64>`, AES-256-GCM con el DEK del
     * tenant — `lib/security/column-cipher.ts`). Es PII bancaria de la misma
     * clase que `employee_profiles.clabe`; un dump de la base no debe entregar
     * la cuenta a la que el grupo transfiere su dinero.
     */
    clabe: text("clabe").notNull(),
    /** Últimos 4 dígitos en claro: es todo lo que la UI muestra jamás. */
    clabeLast4: text("clabe_last4").notNull(),
    /**
     * HMAC-SHA256(CLABE, DEK del tenant) en hex — determinista dentro de una
     * empresa. Existe porque el ciphertext usa un IV por valor y por lo tanto no
     * se puede indexar ni comparar: sin esta columna no habría forma de detectar
     * "esta CLABE ya está registrada" ni "dos proveedores comparten cuenta"
     * (señal de fraude) sin descifrar la tabla completa.
     *
     * Atado al DEK: si el DEK se rota, `clabe` y esta huella quedan ilegibles a
     * la vez. Es la misma deuda que ya tiene `DekService.rotateDek` (el
     * re-cifrado de columnas nunca se implementó), no una nueva.
     */
    clabeFingerprint: text("clabe_fingerprint").notNull(),

    /** Derivados de la CLABE al validarla; se guardan para no re-descifrar. */
    bankCode: text("bank_code").notNull(),
    bankName: text("bank_name").notNull(),

    /**
     * Titular declarado por el proveedor. No es prueba de nada por sí mismo:
     * el paso 3 lo contrasta contra el nombre que devuelve el CEP de Banxico, y
     * ahí es donde una CLABE suplantada se cae.
     */
    accountHolderName: text("account_holder_name").notNull(),

    status: supplierBankAccountStatusEnum("status").default('PENDING_VERIFICATION').notNull(),
    /** Baja lógica. Una cuenta nunca se borra: es evidencia de a quién se pagó. */
    active: boolean("active").default(true).notNull(),

    // --- Verificación de titularidad (el paso 3 llena esto; aquí solo vive) ---
    verifiedAt: timestamp("verified_at"),
    verifiedBy: text("verified_by").references(() => users.id),
    /** 'MANUAL_CEP' en fase 1; el día que exista API bancaria entra otro valor. */
    verificationMethod: text("verification_method"),
    /** CEP de Banxico en R2 — la evidencia de la prueba de centavo. */
    verificationEvidenceUrl: text("verification_evidence_url"),

    rejectedAt: timestamp("rejected_at"),
    rejectedBy: text("rejected_by").references(() => users.id),
    rejectionReason: text("rejection_reason"),

    /** Quién capturó. El verificador tiene que ser alguien distinto. */
    registeredBy: text("registered_by").notNull().references(() => users.id),
    /** Cuenta vigente que ésta pretende sustituir — la traza del cambio. */
    replacesAccountId: uuid("replaces_account_id"),

    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    /**
     * Regla 2, impuesta por la base y no por el código de aplicación: un
     * proveedor no puede tener dos cuentas verificadas y activas. Si la exclusión
     * viviera solo en el servicio, dos peticiones concurrentes la burlarían.
     */
    oneVerifiedActivePerSupplier: uniqueIndex("supplier_bank_accounts_one_verified_active")
        .on(table.supplierId)
        .where(sql`${table.status} = 'VERIFIED' AND ${table.active}`),
    /** Recapturar la misma CLABE de un proveedor no crea filas duplicadas. */
    supplierClabeUnique: uniqueIndex("supplier_bank_accounts_supplier_clabe_unique")
        .on(table.supplierId, table.clabeFingerprint)
        .where(sql`${table.active}`),
    companySupplierIdx: index("supplier_bank_accounts_company_supplier_idx").on(
        table.companyId,
        table.supplierId,
    ),
    /** Para la consulta "¿qué otro proveedor usa esta misma cuenta?". */
    fingerprintIdx: index("supplier_bank_accounts_fingerprint_idx").on(
        table.companyId,
        table.clabeFingerprint,
    ),
    replacesAccountFk: foreignKey({
        columns: [table.replacesAccountId],
        foreignColumns: [table.id],
        name: "supplier_bank_accounts_replaces_account_id_fk",
    }),
}));

export const storageLocations = pgTable("storage_locations", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    name: text("name").notNull(),
    type: storageLocationTypeEnum("type").notNull().default('DRY_STORAGE'),
    orgType: storageLocationOrgTypeEnum("org_type").default('CENTRAL'),
    /** QSR-INV-06 (Task 10): orden físico de recorrido (shelf-to-sheet) en conteos. */
    sortOrder: integer("sort_order"),
    active: boolean("active").default(true),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
});

export const inventoryItems = pgTable("inventory_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    name: text("name").notNull(),
    sku: text("sku"),
    barcode: text("barcode"),
    category: text("category"),
    unit: text("unit").notNull().default('UNIT'), // e.g., KG, L, UNIT, BOX
    // INV-CTL-02: unidad de compra opcional y factor a la unidad base/consumo.
    // Ambos nulos o ambos presentes (factor > 0). Sin unidad de compra el
    // factor efectivo es 1.
    batchAllocationPolicy: text("batch_allocation_policy").notNull().default("FEFO"),
    purchaseUnit: text("purchase_unit"),
    purchaseUnitFactor: numeric("purchase_unit_factor", { precision: 12, scale: 6 }),
    minLevel: integer("min_level").default(0),
    maxLevel: integer("max_level"),
    leadTimeDays: integer("lead_time_days").default(3),
    storageArea: text("storage_area"),
    /** QSR-INV-06 (Task 10): orden de anaquel (shelf-to-sheet) dentro de su categoría/ubicación. */
    shelfSortOrder: integer("shelf_sort_order"),
    allergenInfo: text("allergen_info"),
    storageRequirements: text("storage_requirements"), // Temp/Humidity text
    // Clasificación estructurada para validación de temperatura en recepción
    // (congelado ≤ -18°C, refrigerado 0–4°C, seco sin requisito). Nullable:
    // ítems existentes sin clasificar siguen la regla genérica > 4°C.
    storageType: itemStorageTypeEnum("storage_type"),
    typicalShelfLifeDays: integer("typical_shelf_life_days"),
    active: boolean("active").default(true),
    // Fase 4 (capa dinero): SKUs "alto valor" — dirigen el conteo semanal a
    // 15-30 SKUs que representan el 80% del costo en vez de abandonar el
    // inventario completo. El onboarding limita cuántos pueden marcarse.
    isHighValue: boolean("is_high_value").default(false),
    // Etiquetas libres por item (p.ej. "perecedero", "receta_activa"). Se usan
    // como filtro en los pasos dinámicos de workflow (metadata.dynamicSource).
    // jsonb como el resto de listas del esquema (ver workflowTemplates.tags).
    tags: jsonb("tags").default(sql`'[]'::jsonb`),

    // New fields for Supplier and Pricing
    supplierId: uuid("supplier_id"), // Preferred Supplier
    lastCost: integer("last_cost"), // Unit cost in cents/decimals
    photoUrl: text("photo_url"),
    brand: text("brand"),
    presentation: text("presentation"),
    standardCost: integer("standard_cost"),

    // Average costing
    averageCost: integer("average_cost"), // Weighted average cost in cents
    averageCostUpdatedAt: timestamp("average_cost_updated_at"),

    yieldPercent: integer("yield_percent").default(100), // 0-100, e.g., 84 = 84% yield
    taxRate: integer("tax_rate").default(16).notNull(),
    iepsRate: integer("ieps_rate").default(0).notNull(),

    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
    unique("inventory_item_identity_company_unique").on(table.id, table.companyId),
    // INV-CTL-01: SKU ├║nico por empresa sin distinguir may├║sculas ni espacios
    // en los extremos. Parcial: los ├¡tems sin SKU (NULL/vac├¡o) no compiten.
    uniqueIndex("inventory_items_company_sku_unique")
        .on(table.companyId, sql`lower(btrim(${table.sku}))`)
        .where(sql`${table.sku} IS NOT NULL AND btrim(${table.sku}) <> ''`),
    // INV-CTL-02: el par unidad de compra/factor se captura junto o no existe.
    check("inventory_items_batch_allocation_policy_check", sql`${table.batchAllocationPolicy} IN ('FEFO', 'FIFO')`),
    check("inventory_items_purchase_unit_check", sql`(${table.purchaseUnit} IS NULL AND ${table.purchaseUnitFactor} IS NULL) OR (${table.purchaseUnit} IS NOT NULL AND btrim(${table.purchaseUnit}) <> '' AND ${table.purchaseUnitFactor} IS NOT NULL AND ${table.purchaseUnitFactor} > 0)`),
    pgPolicy("sale_inventory_catalog_tenant", { for: "select", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid` }),
]).enableRLS();

export const inventoryPriceHistory = pgTable("inventory_price_history", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    itemId: uuid("item_id").notNull(),
    previousCost: integer("previous_cost"),
    newCost: integer("new_cost").notNull(),
    supplierId: uuid("supplier_id"), // Optional: if price change is linked to a specific supplier offer
    changedBy: text("changed_by").notNull(), // User ID
    changedAt: timestamp("changed_at").defaultNow().notNull(),
});

export const unitConversions = pgTable("unit_conversions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    fromUnit: text("from_unit").notNull(),
    toUnit: text("to_unit").notNull(),
    // numeric(12,6) y no integer: factores reales de conversión son
    // fraccionarios (kg↔lb = 0.453592, oz↔g = 28.3495). En integer se
    // redondeaban a 0 o 1 y la conversión devolvía basura.
    factor: numeric("factor", { precision: 12, scale: 6 }).notNull(),
    description: text("description"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
    pgPolicy("sale_conversion_catalog_tenant", { for: "select", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid` }),
]).enableRLS();

// INV-CTL-03: equivalencias de unidad específicas por insumo. Tienen prioridad
// sobre `unit_conversions` del tenant y sobre los factores estándar al costear.
export const inventoryItemEquivalences = pgTable("inventory_item_equivalences", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    itemId: uuid("item_id").notNull().references(() => inventoryItems.id),
    fromUnit: text("from_unit").notNull(),
    toUnit: text("to_unit").notNull(),
    factor: numeric("factor", { precision: 12, scale: 6 }).notNull(),
    description: text("description"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => [
    unique("inventory_item_equivalences_identity_unique").on(table.companyId, table.itemId, table.fromUnit, table.toUnit),
    check("inventory_item_equivalences_factor_check", sql`${table.factor} > 0`),
    pgPolicy("sale_inventory_equivalences_tenant", { for: "all", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid`,
        withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid` }),
]).enableRLS();

// ---------------------------------------------------------------------------
// Cantidades en `numeric(12,4)` — misma convención que `stock_counts` (AD-6;
// `stockCounts.countedQuantity` más abajo): una merma o ajuste de 2.5 kg
// guarda 2.5, no 2. `inventory_waste.quantity` y `inventory_movements`
// comparten la convención.
//
// Drizzle 0.45 tipa `numeric` como `string` (verificado 2026-08-11, T1 de
// tasks/plan-inventory-waste.md: `mode: 'number'` existe en drizzle-orm 0.45
// pero este repo no lo usa): toda lectura se coacciona con `Number()` antes
// de operar y toda escritura va como string. Un `+` sobre el valor crudo
// concatenaría en vez de sumar.
// ---------------------------------------------------------------------------
export const inventoryBatches = pgTable("inventory_batches", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    itemId: uuid("item_id").notNull(), // References inventoryItems.id
    branchId: uuid("branch_id").notNull(),
    /** INV-REM-14: ubicación física del lote (Cámara Fría, Congelador, Barra, Seco). */
    storageLocationId: uuid("storage_location_id"),
    supplierId: uuid("supplier_id"),
    lotNumber: text("lot_number"),
    productionDate: timestamp("production_date"),
    expirationDate: timestamp("expiration_date"),
    receivedAt: timestamp("received_at").defaultNow(),
    initialQuantity: numeric("initial_quantity", { precision: 12, scale: 4 }).notNull(),
    currentQuantity: numeric("current_quantity", { precision: 12, scale: 4 }).notNull(),
    unitCost: integer("unit_cost"), // Cost per unit for this specific batch
    status: inventoryBatchStatusEnum("status").default('AVAILABLE'),
    supplierBatchInfo: jsonb("supplier_batch_info"),
    origin: text("origin"), // e.g. 'RECEIVING', 'PRODUCTION', 'TRANSFER'
    parentBatchIds: jsonb("parent_batch_ids"), // UUIDs of batches consumed to produce this one
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => {
    const scope = sql`EXISTS (SELECT 1 FROM public.branches b JOIN public.inventory_items i ON i.id = ${table.itemId}
        WHERE b.id = ${table.branchId} AND b.company_id = nullif(current_setting('app.current_company_id', true), '')::uuid
        AND i.company_id = b.company_id)
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
            OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`;
    return [pgPolicy("sale_batch_application_tenant", { for: "all", to: "public", using: scope, withCheck: scope })];
}).enableRLS();

export const inventoryMovements = pgTable("inventory_movements", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id"), // Optional, if tracking by batch
    type: inventoryTransactionTypeEnum("type").notNull(),
    quantityChange: numeric("quantity_change", { precision: 12, scale: 4 }).notNull(), // Positive or negative
    fromLocationId: uuid("from_location_id"), // Origin storage location
    toLocationId: uuid("to_location_id"), // Destination storage location
    reason: text("reason"),
    referenceId: text("reference_id"), // Could be workflow instance ID or order ID
    performedBy: text("performed_by"), // User ID
    timestamp: timestamp("timestamp").defaultNow().notNull(),
}, (table) => ({
    movementsBranchItemIdx: index("movements_branch_item_idx").on(table.branchId, table.itemId, table.timestamp),
    saleMovementApplicationTenant: pgPolicy("sale_movement_application_tenant", { for: "all", to: "public",
        using: sql`EXISTS (SELECT 1 FROM public.branches b JOIN public.inventory_items i ON i.id = ${table.itemId}
            WHERE b.id = ${table.branchId} AND b.company_id = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND i.company_id = b.company_id)
            AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
                OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`,
        withCheck: sql`EXISTS (SELECT 1 FROM public.branches b JOIN public.inventory_items i ON i.id = ${table.itemId}
            WHERE b.id = ${table.branchId} AND b.company_id = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND i.company_id = b.company_id)
            AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
                OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)
            AND (${table.batchId} IS NULL OR EXISTS (SELECT 1 FROM public.inventory_batches batch
                WHERE batch.id = ${table.batchId} AND batch.item_id = ${table.itemId} AND batch.branch_id = ${table.branchId}))` }),
})).enableRLS();

// Temperature Monitoring Logs
export const temperatureLogs = pgTable("temperature_logs", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  branchId: uuid("branch_id").notNull(),
  equipmentId: uuid("equipment_id"),
  workflowInstanceId: uuid("workflow_instance_id"),
  readingValue: integer("reading_value").notNull(),
  unit: text("unit").default('C'),
  location: text("location"),
  isCompliant: boolean("is_compliant").default(true),
  minThreshold: integer("min_threshold"),
  maxThreshold: integer("max_threshold"),
  capturedBy: text("captured_by"),
  captureMethod: text("capture_method").default('MANUAL'),
  photoUrl: text("photo_url"),
  notes: text("notes"),
  timestamp: timestamp("timestamp").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Cost Tracking Records
export const costRecords = pgTable("cost_records", {
  id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
  companyId: uuid("company_id").notNull(),
  branchId: uuid("branch_id"),
  category: text("category").notNull(),
  amount: integer("amount").notNull(),
  description: text("description"),
  referenceId: text("reference_id"),
  recordedBy: text("recorded_by"),
  periodStart: timestamp("period_start"),
  periodEnd: timestamp("period_end"),
  recordedAt: timestamp("recorded_at").defaultNow().notNull(),
  createdAt: timestamp("created_at").defaultNow(),
});

// Purchase Order Statuses
export const purchaseOrderStatusEnum = pgEnum("purchase_order_status", ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SENT', 'PARTIALLY_RECEIVED', 'CLOSED', 'CANCELLED']);
export const purchaseOrderItemStatusEnum = pgEnum("purchase_order_item_status", ['PENDING', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED']);

// Requisitions (internal requests for items)
export const requisitions = pgTable("requisitions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    requisitionNumber: text("requisition_number").notNull().unique(),
    status: text("status").default('PENDING').notNull(), // PENDING, APPROVED, REJECTED, CONVERTED
    requestedBy: text("requested_by").notNull(),
    approvedBy: text("approved_by"),
    notes: text("notes"),
    dateRequired: timestamp("date_required"),
    requestedAt: timestamp("requested_at").defaultNow().notNull(),
    approvedAt: timestamp("approved_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const requisitionItems = pgTable("requisition_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    requisitionId: uuid("requisition_id").notNull(),
    itemId: uuid("item_id").notNull(),
    requestedQuantity: numeric("requested_quantity", { precision: 12, scale: 4 }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Purchase Orders
export const purchaseOrders = pgTable("purchase_orders", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    poNumber: text("po_number").notNull().unique(),
    supplierId: uuid("supplier_id").notNull(),
    status: purchaseOrderStatusEnum("status").default('DRAFT').notNull(),
    requisitionId: uuid("requisition_id"),
    requestedBy: text("requested_by").notNull(),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at"),
    rejectionReason: text("rejection_reason"),
    dateOrdered: timestamp("date_ordered"),
    dateRequired: timestamp("date_required"),
    expectedDeliveryDate: timestamp("expected_delivery_date"),
    subtotal: integer("subtotal"),
    taxAmount: integer("tax_amount"),
    iepsAmount: integer("ieps_amount").default(0).notNull(),
    totalAmount: integer("total_amount"),
    currency: text("currency").default('MXN'),
    notes: text("notes"),
    termsConditions: text("terms_conditions"),
    // Control OC/OS: tipo de compra, centro de costo y componentes del folio OC-[SUC]-[AÑO]-[N]
    purchaseType: purchaseTypeEnum("purchase_type").default('PROGRAMADA'),
    costCenterId: uuid("cost_center_id"),
    folioYear: integer("folio_year"),
    folioSequence: integer("folio_sequence"),
    sentAt: timestamp("sent_at"),
    receivedAt: timestamp("received_at"),
    cancelledAt: timestamp("cancelled_at"),
    cancellationReason: text("cancellation_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const purchaseOrderItems = pgTable("purchase_order_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    poId: uuid("po_id").notNull(),
    itemId: uuid("item_id").notNull(),
    orderedQuantity: numeric("ordered_quantity", { precision: 12, scale: 4 }).notNull(),
    receivedQuantity: numeric("received_quantity", { precision: 12, scale: 4 }).default("0"),
    unitCost: integer("unit_cost").notNull(),
    lineTotal: integer("line_total"),
    taxRate: integer("tax_rate").default(16).notNull(),
    taxAmount: integer("tax_amount").default(0).notNull(),
    iepsRate: integer("ieps_rate").default(0).notNull(),
    iepsAmount: integer("ieps_amount").default(0).notNull(),
    status: purchaseOrderItemStatusEnum("status").default('PENDING').notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Inventory Transfers between branches
export const inventoryTransfers = pgTable("inventory_transfers", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    transferNumber: text("transfer_number").notNull().unique(), // e.g., TRF-2024-001
    
    // Origin and destination branches
    fromBranchId: uuid("from_branch_id").notNull(),
    toBranchId: uuid("to_branch_id").notNull(),
    
    // Status tracking
    status: inventoryTransferStatusEnum("status").default('PENDING').notNull(),
    
    // Request details
    requestedBy: text("requested_by").notNull(), // User ID who requested
    approvedBy: text("approved_by"), // User ID who approved
    shippedBy: text("shipped_by"), // User ID who shipped
    receivedBy: text("received_by"), // User ID who received
    
    // Timestamps
    requestedAt: timestamp("requested_at").defaultNow().notNull(),
    approvedAt: timestamp("approved_at"),
    shippedAt: timestamp("shipped_at"),
    receivedAt: timestamp("received_at"),
    cancelledAt: timestamp("cancelled_at"),
    
    // Additional info
    notes: text("notes"),
    rejectionReason: text("rejection_reason"),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Transfer line items
export const inventoryTransferItems = pgTable("inventory_transfer_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    transferId: uuid("transfer_id").notNull(), // References inventoryTransfers.id
    
    // Item details
    itemId: uuid("item_id").notNull(),
    batchId: uuid("batch_id"), // Specific batch being transferred
    
    // Quantities
    /**
     * QSR-07 — `numeric(12,4)`, igual que `inventory_batches`: soporta 1.5 kg
     * sin redondear. Antes eran `integer` y la recepción exigía enteros.
     */
    requestedQuantity: numeric("requested_quantity", { precision: 12, scale: 4 }).notNull(),
    approvedQuantity: numeric("approved_quantity", { precision: 12, scale: 4 }), // May approve less than requested
    shippedQuantity: numeric("shipped_quantity", { precision: 12, scale: 4 }),
    receivedQuantity: numeric("received_quantity", { precision: 12, scale: 4 }),
    
    // Additional info
    notes: text("notes"),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/**
 * QSR-08 — asignación por lote de cada envío de transferencia (P0-01).
 *
 * `shipTransfer` ya descontaba varios lotes por FEFO, pero la partida sólo
 * conservaba el `batch_id` del lote con mayor asignación; la recepción creaba
 * un lote con esa identidad y sin costo. Esta tabla es la evidencia del envío:
 * una fila por (partida, lote) con la cantidad, la identidad del lote y el
 * costo capturados en el instante del envío.
 *
 * `lot_number`, `expiration_date` y `unit_cost_cents` son una fotografía, no
 * una referencia: el lote de origen puede vaciarse o corregirse después y el
 * envío debe seguir siendo explicable. `unit_cost_cents` NULL significa que el
 * costo se desconocía al enviar — no que fuera cero.
 *
 * `inventory_transfer_items.batch_id` se mantiene por compatibilidad del lector
 * antiguo (lote principal); la fuente de verdad del desglose es esta tabla.
 */
export const inventoryTransferAllocations = pgTable("inventory_transfer_allocations", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    transferId: uuid("transfer_id").notNull().references(() => inventoryTransfers.id, { onDelete: "cascade" }),
    transferItemId: uuid("transfer_item_id").notNull().references(() => inventoryTransferItems.id, { onDelete: "cascade" }),
    itemId: uuid("item_id").notNull(),
    /** Lote del que salió la mercancía. */
    sourceBatchId: uuid("source_batch_id").notNull(),
    /** `FEFO` cuando el sistema eligió; `EXPLICIT` cuando se pidió un lote. */
    allocationMethod: text("allocation_method").notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    lotNumber: text("lot_number"),
    expirationDate: timestamp("expiration_date"),
    unitCostCents: integer("unit_cost_cents"),
    /**
     * QSR-09 — cantidad recibida de esta asignación. `null` mientras la
     * transferencia no se ha recibido; `0` es una recepción válida sin
     * mercancía (todo el lote se registra como merma en tránsito).
     */
    receivedQuantity: numeric("received_quantity", { precision: 12, scale: 4 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
    transferItemIdx: index("inventory_transfer_allocations_item_idx").on(table.transferItemId),
    // Una partida no puede asignar el mismo lote dos veces: duplicaría el envío.
    itemBatchUnique: uniqueIndex("inventory_transfer_allocations_item_batch_unique").on(
        table.transferItemId,
        table.sourceBatchId,
    ),
}));

// Relationships/Foreign Keys (Defined implicitly via standard Drizzle references if needed,
// but often standard FK constraints are enough in 'foreignKeys' object, or inline 'references')

// Notifications table
export const notifications = pgTable("notifications", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    type: notificationTypeEnum("type").notNull(),
    actionUrl: text("action_url"),
    actionLabel: text("action_label"),
    read: boolean("read").notNull().default(false),
    readAt: timestamp("read_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
});

// Notification Preferences table
export const notificationPreferences = pgTable("notification_preferences", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().unique(),

    // Channel preferences
    whatsappEnabled: boolean("whatsapp_enabled").notNull().default(true),
    emailEnabled: boolean("email_enabled").notNull().default(true),
    inAppEnabled: boolean("in_app_enabled").notNull().default(true),

    // Event preferences
    workflowAssignments: boolean("workflow_assignments").notNull().default(true),
    workflowDueSoon: boolean("workflow_due_soon").notNull().default(true),
    workflowOverdue: boolean("workflow_overdue").notNull().default(true),
    incidents: boolean("incidents").notNull().default(true),
    inventoryAlerts: boolean("inventory_alerts").notNull().default(true),
    // C32: preferencias por tipo que la interfaz ya ofrecía y la API inventaba
    // como `true` en cada lectura. Sin columna no había nada que conservar.
    shiftReminders: boolean("shift_reminders").notNull().default(true),
    scheduleChanges: boolean("schedule_changes").notNull().default(true),

    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const inventoryAuditActionEnum = pgEnum("inventory_audit_action", ['CREATE', 'UPDATE', 'DELETE']);
export const inventoryAuditEntityEnum = pgEnum("inventory_audit_entity", ['ITEM', 'BATCH', 'MOVEMENT', 'TRANSFER', 'WASTE', 'RECEIVING', 'ADJUSTMENT', 'SUPPLIER', 'PURCHASE_ORDER', 'PAYEE']);

export const inventoryAuditLog = pgTable("inventory_audit_log", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),

    action: inventoryAuditActionEnum("action").notNull(),
    entityType: inventoryAuditEntityEnum("entity_type").notNull(),
    entityId: text("entity_id"),

    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),

    performedBy: text("performed_by").notNull(),
    performedAt: timestamp("performed_at").defaultNow().notNull(),
    reason: text("reason"),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),

    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Inventory Alerts table
export const inventoryAlertStatusEnum = pgEnum("inventory_alert_status", ['ACTIVE', 'VIEWED', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED']);
export const inventoryAlertTypeEnum = pgEnum("inventory_alert_type", ['LOW_STOCK', 'OUT_OF_STOCK', 'EXPIRING_SOON', 'EXPIRED', 'PRICE_INCREASE', 'HIGH_VARIANCE', 'ANOMALOUS_WASTE', 'YIELD_DROP']);
/**
 * Causas de merma del manual (loteprod §8.1). Los 3 últimos valores entran en la
 * misma migración (Tasks 4 y 11 del plan loteprod-gaps) para no repetir
 * `ALTER TYPE` sobre el mismo enum:
 *   HOLD_TIME       — venció el tiempo de retención en línea (§6.4)
 *   PREPARATION     — recorte/grasa/merma de proceso, se contrasta con el rendimiento esperado
 *   CUSTOMER_RETURN — devolución del cliente
 * Agregar siempre AL FINAL: `ALTER TYPE ... ADD VALUE` es aditivo y el orden es el
 * del enum en Postgres.
 */
export const inventoryWasteReasonEnum = pgEnum("inventory_waste_reason", ['EXPIRED', 'DAMAGED', 'QUALITY', 'SPILLAGE', 'OTHER', 'STAFF', 'COURTESY', 'HOLD_TIME', 'PREPARATION', 'CUSTOMER_RETURN']);

export const inventoryAlerts = pgTable("inventory_alerts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    itemId: uuid("item_id").notNull().references(() => inventoryItems.id),

    // Alert details
    type: inventoryAlertTypeEnum("type").notNull(),
    severity: text("severity").notNull(), // BAJA, MEDIA, ALTA, CRITICA
    status: inventoryAlertStatusEnum("status").notNull().default('ACTIVE'),

    // Stock snapshot at detection time
    currentStock: integer("current_stock").notNull(),
    minLevel: integer("min_level").notNull(),
    batchId: uuid("batch_id"), // Reference to specific batch if applicable

    // Timestamps
    detectedAt: timestamp("detected_at").notNull().defaultNow(),
    viewedAt: timestamp("viewed_at"),
    resolvedAt: timestamp("resolved_at"),
    resolvedBy: text("resolved_by"), // User ID

    // Notes
    notes: text("notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// Inventory Knowledge Graph — aggregated metrics per item per branch
export const inventoryKnowledgeGraph = pgTable("inventory_knowledge_graph", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    itemId: uuid("item_id").notNull(),

    // Consumption metrics
    avgDailyConsumption: integer("avg_daily_consumption"),
    consumptionTrend: integer("consumption_trend"), // Positive = increasing, negative = decreasing
    consumptionVolatility: integer("consumption_volatility"), // Std dev of daily consumption

    // Waste metrics
    avgWastePercent: integer("avg_waste_percent"), // Basis points (0-10000)
    wasteTrend: integer("waste_trend"),
    totalWasteLoss: integer("total_waste_loss"), // In cents

    // Stock metrics
    avgStockLevel: integer("avg_stock_level"),
    stockoutCount: integer("stockout_count"),
    avgLeadTimeDays: integer("avg_lead_time_days"),

    // Period
    period: text("period").notNull().default('DAILY'), // DAILY, WEEKLY, MONTHLY
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),

    lastMovementAt: timestamp("last_movement_at"),
    computedAt: timestamp("computed_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    kgBranchItemIdx: index("kg_branch_item_idx").on(table.branchId, table.itemId),
}));

// Inventory Waste Tracking table
export const inventoryWaste = pgTable("inventory_waste", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    batchId: uuid("batch_id").references(() => inventoryBatches.id),
    /**
     * Nullable desde Task 5 (§6.4): la merma por tiempo de retención es de un
     * producto TERMINADO (una tanda de `production_results`), no de un insumo.
     * El producto terminado no existe como `inventory_items` — la producción no
     * crea lote de salida — así que exigir `itemId` obligaba a inventar un
     * insumo falso. Toda merma de insumo lo sigue trayendo; sólo HOLD_TIME lo
     * deja en null y se identifica por `productionResultId`/`recipeId`.
     */
    itemId: uuid("item_id").references(() => inventoryItems.id),

    // Waste details
    // Cantidad en `numeric(12,4)` (string en TS, ver arriba en inventoryBatches):
    // una merma de 0.4 kg guarda 0.4000, no 0.
    quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
    unit: text("unit").notNull(),
    reason: inventoryWasteReasonEnum("reason").notNull(),
    costPerUnit: integer("cost_per_unit"), // In cents
    totalLoss: integer("total_loss"), // In cents

    /** Instancia de workflow que originó la merma. Null = captura manual (A9). */
    workflowInstanceId: uuid("workflow_instance_id"),
    /**
     * Qué la generó: `workflow_merma` (captura del operador), `diferencia_conteo`
     * (varianza de un conteo) o `lote_insuficiente` (faltante de producción).
     * Null para la merma capturada por API. Discrimina las dos primeras cuando
     * conviven en la misma instancia (A9).
     */
    origin: text("origin"),

    /**
     * Foto de la merma exigida por el template de workflow (`merma-evidence-{itemId}`).
     * Null en captura manual y en registros anteriores a Task 4
     * (plan-mermas-historial): el extractor descartaba la URL hasta el fix.
     */
    evidenceUrl: text("evidence_url"),

    /**
     * Task 3 (plan-loteprod-gaps §8.1): STAFF/COURTESY nacen PENDING_APPROVAL
     * y NO descuentan inventario hasta que un GERENTE+ aprueba; rechazada queda
     * REJECTED sin movimiento. Todo lo demás nace AUTO (sin flujo de aprobación).
     */
    approvalStatus: text("approval_status").default("AUTO").notNull(), // AUTO | PENDING_APPROVAL | APPROVED | REJECTED
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at"),

    /**
     * Task 11 (loteprod §8.1, merma por preparación). Solo se llenan cuando
     * `reason = 'PREPARATION'`: la receta contra la que se procesó, cuánto se
     * procesó en bruto y cuánta merma esperaba el rendimiento de la ficha
     * (`recipe_items.yield_percent`). `yieldFlagged` marca la fila para revisión
     * cuando la merma real se desvía del esperado más allá del umbral
     * (`lib/inventory/waste-yield.ts`) — es lo que convierte el §8.3
     * causa→acción en algo consultable en vez de un OTHER más.
     */
    recipeId: uuid("recipe_id").references(() => recipes.id),
    processedQuantity: numeric("processed_quantity", { precision: 12, scale: 4 }),
    expectedQuantity: numeric("expected_quantity", { precision: 12, scale: 4 }),
    yieldFlagged: boolean("yield_flagged").default(false).notNull(),

    /**
     * Task 5 (§6.4): tanda de producción que venció en línea. Su único parcial
     * (abajo) es la idempotencia A9 del descarte: la confirmación del turno y
     * el cierre automático del cron escriben por el mismo camino y la segunda
     * escritura no entra. Null en toda merma que no sea de retención.
     */
    productionResultId: uuid("production_result_id"),

    // Audit
    recordedBy: text("recorded_by").notNull(), // User ID
    recordedAt: timestamp("recorded_at").notNull().defaultNow(),
    notes: text("notes"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
    // Idempotencia (A9, cierra AD-4). `lote_insuficiente` queda FUERA a
    // propósito: una instancia escribe legítimamente una fila por receta para
    // el mismo insumo, así que el único la borraría en silencio. Ésa no la
    // necesita — su idempotencia viene del único de `production_results`, que
    // corta antes de llegar aquí.
    inventoryWasteInstanceItemOriginUnique: uniqueIndex("inventory_waste_instance_item_origin_unique")
        .on(table.workflowInstanceId, table.itemId, table.origin)
        .where(sql`${table.workflowInstanceId} IS NOT NULL AND ${table.origin} <> 'lote_insuficiente'`),
    // Task 5 (A9): una tanda vencida genera UNA merma, la confirme el turno o
    // la cierre el cron pasada la gracia.
    inventoryWasteProductionResultUnique: uniqueIndex("inventory_waste_production_result_unique")
        .on(table.productionResultId)
        .where(sql`${table.productionResultId} IS NOT NULL`),
    executiveWasteReader: pgPolicy("executive_waste_reader", {
        for: "select", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = ${table.branchId} AND b.company_id = ${table.companyId})
            AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
                OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`,
    }),
})).enableRLS();

/**
 * Estado de notificación de caducidad por (lote, ventana) — Task 2 del plan
 * loteprod-gaps (manual loteprod.md §5.4). El cron cada 6h clasifica los lotes
 * disponibles en ventanas ≤48h / ≤24h / vencido; este registro evita
 * re-notificar el mismo lote por la misma ventana en corridas posteriores.
 *
 * La idempotencia es el único (batchId, window): el disparador es el cron, no
 * una captura de workflow, así que aquí no aplica el patrón A9.
 */
export const inventoryExpirationAlerts = pgTable("inventory_expiration_alerts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    batchId: uuid("batch_id").notNull().references(() => inventoryBatches.id),
    /** Ventana ya notificada: 'ADVANCE' | 'H48' | 'H24' | 'EXPIRED'. */
    window: text("window").notNull(),
    notifiedAt: timestamp("notified_at").defaultNow().notNull(),
}, (table) => ({
    // Un lote se notifica una sola vez por ventana aunque el cron corra cada 6h.
    batchWindowUnique: uniqueIndex("inventory_expiration_alerts_batch_window_unique")
        .on(table.batchId, table.window),
}));

// WhatsApp Sessions table
export const whatsappSessionStatusEnum = pgEnum("whatsapp_session_status", ['DISCONNECTED', 'CONNECTING', 'CONNECTED', 'FAILED']);

export const whatsappSessions = pgTable("whatsapp_sessions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // WhatsApp session info
    sessionId: text("session_id").notNull().unique(), // External session ID from WhatsApp API
    phoneNumber: text("phone_number"), // Connected WhatsApp number

    // Status
    status: whatsappSessionStatusEnum("status").default('DISCONNECTED').notNull(),
    qrCode: text("qr_code"), // Base64 QR code for scanning
    qrCodeExpiresAt: timestamp("qr_code_expires_at"),

    // Connection metadata
    connectedAt: timestamp("connected_at"),
    lastActivityAt: timestamp("last_activity_at"),
    disconnectedAt: timestamp("disconnected_at"),

    // Configuration
    webhookUrl: text("webhook_url"),
    isActive: boolean("is_active").default(true),

    // Error tracking
    lastError: text("last_error"),
    errorCount: integer("error_count").default(0),

    // Audit
    createdBy: text("created_by").notNull(), // User ID who set up
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// WhatsApp Message Log (for debugging and analytics)
export const whatsappConversationStatusEnum = pgEnum("whatsapp_conversation_status", ['ACTIVE', 'WAITING_EVIDENCE', 'COMPLETED', 'TIMEOUT', 'CANCELLED']);

export const whatsappConversationStates = pgTable("whatsapp_conversation_states", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userPhone: text("user_phone").notNull(),
    userId: text("user_id").references(() => users.id),

    // Workflow context
    workflowInstanceId: uuid("workflow_instance_id").references(() => workflowInstances.id),
    currentStepId: uuid("current_step_id"),
    stepIndex: integer("step_index"),

    // State
    status: whatsappConversationStatusEnum("status").notNull().default('ACTIVE'),
    lastMessageAt: timestamp("last_message_at").notNull().defaultNow(),
    expiresAt: timestamp("expires_at"),

    // Metadata
    context: jsonb("context").default('{}'),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const whatsappMessages = pgTable("whatsapp_messages", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    sessionId: uuid("session_id").notNull().references(() => whatsappSessions.id),

    // Message details
    direction: text("direction").notNull(), // 'INBOUND' | 'OUTBOUND'
    from: text("from").notNull(), // Phone number
    to: text("to").notNull(), // Phone number
    messageType: text("message_type").notNull(), // 'text' | 'image' | 'document' | etc
    content: text("content"), // Message text
    mediaUrl: text("media_url"), // If media message

    // Processing
    command: text("command"), // Parsed command if applicable
    processed: boolean("processed").default(false),
    processingError: text("processing_error"),

    // Status tracking
    status: text("status").default('pending'), // 'pending' | 'sent' | 'delivered' | 'read' | 'failed'
    updatedAt: timestamp("updated_at").defaultNow(),

    // Metadata
    externalMessageId: text("external_message_id"), // External WhatsApp message ID
    timestamp: timestamp("timestamp").defaultNow().notNull(),
});

// KPI System Definitions
export const kpiMetricTypeEnum = pgEnum("kpi_metric_type", ['PERCENTAGE', 'COUNT', 'AVERAGE', 'SUM', 'TIME', 'RATIO']);
export const kpiFrequencyEnum = pgEnum("kpi_frequency", ['REALTIME', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY']);
export const kpiThresholdTypeEnum = pgEnum("kpi_threshold_type", ['MIN', 'MAX', 'TARGET', 'RANGE']);
export const kpiAlertStatusEnum = pgEnum("kpi_alert_status", ['ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'FALSE_POSITIVE']);

// KPI Definitions Table
export const kpiDefinitions = pgTable("kpi_definitions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id"), // null = company-wide KPI
    
    // KPI Configuration
    name: text("name").notNull(),
    description: text("description"),
    formula: text("formula").notNull(), // Expression formula (e.g., "completed_workflows / total_workflows * 100")
    metricType: kpiMetricTypeEnum("metric_type").notNull(), // PERCENTAGE, COUNT, AVERAGE, etc.
    
    // Target and Thresholds
    target: integer("target"), // Target value (for percentage: 0-100, for count: absolute number)
    warningThreshold: integer("warning_threshold"), // Yellow alert threshold
    criticalThreshold: integer("critical_threshold"), // Red alert threshold
    thresholdType: kpiThresholdTypeEnum("threshold_type").default('TARGET'), // MIN, MAX, TARGET, RANGE
    
    // Calculation Settings
    frequency: kpiFrequencyEnum("frequency").notNull().default('DAILY'), // How often to calculate
    dataRetentionDays: integer("data_retention_days").default(90), // How long to keep historical data
    
    // Display Settings
    unit: text("unit").default(''), // e.g., '%', 'hrs', 'units'
    decimalPlaces: integer("decimal_places").default(2),
    category: text("category").default('OPERATIONS'), // OPERATIONS, COMPLIANCE, LABOR, INVENTORY
    
    // Status
    active: boolean("active").default(true),
    isSystem: boolean("is_system").default(false), // System KPIs cannot be deleted
    
    // Audit
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// KPI Historical Values Table
export const kpiHistory = pgTable("kpi_history", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    kpiId: uuid("kpi_id").notNull().references(() => kpiDefinitions.id),
    branchId: uuid("branch_id"), // Denormalized for easier querying
    
    // Value
    value: integer("value").notNull(), // Stored as integer (e.g., 85.50 = 8550 for percentages)
    rawValue: text("raw_value"), // Optional: store raw calculation data
    
    // Period
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),
    
    // Status at calculation time
    status: text("status").default('NORMAL'), // NORMAL, WARNING, CRITICAL
    target: integer("target"), // Snapshot of target at calculation time
    targetAchieved: boolean("target_achieved"),
    
    // Metadata
    calculatedAt: timestamp("calculated_at").defaultNow().notNull(),
    metadata: jsonb("metadata"), // Additional context (e.g., { totalWorkflows: 100, completed: 85 })
});

// KPI Alerts Table
export const kpiAlerts = pgTable("kpi_alerts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    kpiId: uuid("kpi_id").notNull().references(() => kpiDefinitions.id),
    branchId: uuid("branch_id"),
    
    // Alert Details
    alertType: text("alert_type").notNull(), // 'WARNING' | 'CRITICAL'
    status: kpiAlertStatusEnum("status").default('ACTIVE').notNull(),
    triggeredValue: integer("triggered_value").notNull(), // KPI value when alert triggered
    threshold: integer("threshold").notNull(), // Threshold that was crossed
    
    // Message
    title: text("title").notNull(),
    message: text("message").notNull(),
    
    // Resolution
    acknowledgedBy: text("acknowledged_by"), // User ID who acknowledged
    acknowledgedAt: timestamp("acknowledged_at"),
    resolutionNotes: text("resolution_notes"),
    resolvedBy: text("resolved_by"), // User ID who resolved
    resolvedAt: timestamp("resolved_at"),
    
    // Notification tracking
    notifiedUsers: jsonb("notified_users"), // Array of user IDs who were notified
    notificationSent: boolean("notification_sent").default(false),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Vacation Requests table
export const vacationStatusEnum = pgEnum("vacation_status", ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED']);

export const vacationRequests = pgTable("vacation_requests", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),

    // Vacation period
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date").notNull(),
    totalDays: integer("total_days").notNull(),

    // Status tracking
    status: vacationStatusEnum("status").default('PENDING').notNull(),

    // Approval workflow
    requestedAt: timestamp("requested_at").defaultNow().notNull(),
    approvedBy: text("approved_by"), // User ID of approver
    approvedAt: timestamp("approved_at"),
    rejectedBy: text("rejected_by"),
    rejectedAt: timestamp("rejected_at"),
    cancelledAt: timestamp("cancelled_at"),

    // Comments and notes
    reason: text("reason"), // Employee's reason for vacation
    managerComments: text("manager_comments"),
    rejectionReason: text("rejection_reason"),

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
    pgPolicy("vacation_runtime_read", { for: "select", to: "public",
        using: sql`public.vacation_request_scope(${table.companyId}, ${table.branchId}, ${table.userId}, 'read')` }),
    // Existing payroll jobs have a separate purpose role and company context.
    // The HTTP runtime must never use this role or inherit its privileges.
    pgPolicy("vacation_payroll_read", { for: "select", to: "public",
        using: sql`current_user = 'pulso_app'
            AND ${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
                OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)` }),
    pgPolicy("vacation_runtime_insert", { for: "insert", to: "public",
        withCheck: sql`public.vacation_request_scope(${table.companyId}, ${table.branchId}, ${table.userId}, 'request')
            AND ${table.status} = 'PENDING' AND ${table.approvedBy} IS NULL AND ${table.approvedAt} IS NULL
            AND ${table.rejectedBy} IS NULL AND ${table.rejectedAt} IS NULL AND ${table.cancelledAt} IS NULL` }),
    pgPolicy("vacation_runtime_update", { for: "update", to: "public",
        using: sql`public.vacation_request_scope(${table.companyId}, ${table.branchId}, ${table.userId}, 'write')`,
        withCheck: sql`public.vacation_request_scope(${table.companyId}, ${table.branchId}, ${table.userId},
            CASE WHEN ${table.status} IN ('APPROVED','REJECTED') THEN 'decide'
                WHEN ${table.status} = 'CANCELLED' THEN 'write' ELSE 'invalid' END)` }),
]).enableRLS();

// =====================================================
// EMPLOYEE RECORD MANAGEMENT SYSTEM
// =====================================================

// Employee Status Enum
export const employeeStatusEnum = pgEnum("employee_status", [
    'ONBOARDING', 'ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED', 'RESIGNED'
]);

// Contract Type Enum (Mexican Labor Law)
export const contractTypeEnum = pgEnum("contract_type", [
    'DETERMINATE', 'INDETERMINATE', 'PROBATION', 'TRAINING', 'SEASONAL', 'PART_TIME'
]);

// Work Regime Enum
export const workRegimeEnum = pgEnum("work_regime", [
    'DAILY', 'MIXED', 'NIGHT', 'SPLIT_SHIFT', 'ON_CALL'
]);

// Payment Method Enum
export const paymentMethodEnum = pgEnum("payment_method", [
    'BANK_TRANSFER', 'CHECK', 'CASH', 'PAYROLL_CARD'
]);

// Gender Enum
export const genderEnum = pgEnum("gender", [
    'MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'
]);

// Marital Status Enum
export const maritalStatusEnum = pgEnum("marital_status", [
    'SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED', 'COMMON_LAW'
]);

// Blood Type Enum
export const bloodTypeEnum = pgEnum("blood_type", [
    'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'
]);

// Audit Action Enum
export const auditActionEnum = pgEnum("audit_action", [
    'CREATE', 'UPDATE', 'DELETE', 'VIEW', 'EXPORT', 'IMPORT'
]);

// Onboarding Step Status
export const onboardingStepStatusEnum = pgEnum("onboarding_step_status", [
    'PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED', 'BLOCKED'
]);

// Offboarding Reason
export const offboardingReasonEnum = pgEnum("offboarding_reason", [
    'VOLUNTARY_RESIGNATION', 'TERMINATION_WITH_CAUSE', 'TERMINATION_WITHOUT_CAUSE',
    'CONTRACT_EXPIRED', 'RETIREMENT', 'DEATH', 'MUTUAL_AGREEMENT', 'OTHER'
]);

// Performance Review Enums
export const reviewTypeEnum = pgEnum("review_type", ['SELF', 'MANAGER', 'PEER', '360']);
export const reviewStatusEnum = pgEnum("review_status", ['DRAFT', 'IN_PROGRESS', 'COMPLETED', 'SUBMITTED']);
export const goalStatusEnum = pgEnum("goal_status", ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);

// Leave Management Enums
export const leaveTypeEnum = pgEnum("leave_type", [
    'VACATION', 'SICK_LEAVE', 'PERSONAL', 'MATERNITY', 'PATERNITY', 'BEREAVEMENT', 'TRAINING', 'JURY_DUTY', 'OTHER'
]);
export const leaveStatusEnum = pgEnum("leave_status", ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED']);

// Employee Profile Extension (extends users table)
export const employeeProfiles = pgTable("employee_profiles", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id), // Links to users table

    // Personal Information
    dateOfBirth: timestamp("date_of_birth"),
    curp: text("curp"), // Mexican unique population registry code
    rfc: text("rfc"), // Mexican tax ID
    nss: text("nss"), // Mexican social security number
    gender: genderEnum("gender"),
    maritalStatus: maritalStatusEnum("marital_status"),
    bloodType: bloodTypeEnum("blood_type"),
    nationality: text("nationality").default('MEXICANA'),

    // Contact Information
    personalEmail: text("personal_email"),
    personalPhone: text("personal_phone"),
    address: jsonb("address"), // { street, exteriorNumber, interiorNumber, neighborhood, city, state, zipCode }
    city: text("city"),
    state: text("state"),
    zipCode: text("zip_code"),

    // Emergency Contact
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactPhone: text("emergency_contact_phone"),
    emergencyContactEmail: text("emergency_contact_email"),
    emergencyContactRelationship: text("emergency_contact_relationship"), // Spouse, Parent, Sibling, etc.

    // Bank Information (for payroll)
    bankName: text("bank_name"),
    clabe: text("clabe"), // Mexican bank account number (18 digits)
    cardNumber: text("card_number"), // Last 4 digits for display
    paymentMethod: paymentMethodEnum("payment_method").default('BANK_TRANSFER'),

    // Professional Information
    employeeNumber: text("employee_number"), // Internal employee ID
    department: text("department"), // Area/department
    position: text("position"), // Job title
    supervisorId: text("supervisor_id"), // References users.id
    hireDate: timestamp("hire_date"), // Date hired
    seniorityDate: timestamp("seniority_date"), // Date for seniority calculations (vacation accrual)
    probationEndDate: timestamp("probation_end_date"),

    // Employment Status
    employeeStatus: employeeStatusEnum("employee_status").default('ONBOARDING'),
    isActive: boolean("is_active").default(false),
    terminationDate: timestamp("termination_date"),
    terminationReason: offboardingReasonEnum("termination_reason"),
    rehireEligible: boolean("rehire_eligible").default(true), // Can be rehired?

    // Work Schedule Defaults
    defaultShiftId: uuid("default_shift_id"), // References planned_shifts.id
    standardHoursPerWeek: integer("standard_hours_per_week").default(48),

    // Additional Information
    languages: jsonb("languages"), // Array of languages spoken
    skills: jsonb("skills"), // Array of skills/certifications
    notes: text("notes"), // Internal notes (visible to HR/Managers only)

    // Profile Photo
    profilePhotoUrl: text("profile_photo_url"),

    // Audit
    createdBy: text("created_by").notNull(), // User ID who created
    updatedBy: text("updated_by"), // User ID who last updated
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});



// Employee Contracts
export const employeeContracts = pgTable("employee_contracts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),

    // Contract Information
    contractNumber: text("contract_number").notNull(), // Internal contract ID
    contractType: contractTypeEnum("contract_type").notNull().default('INDETERMINATE'),
    workRegime: workRegimeEnum("work_regime").notNull().default('DAILY'),

    // Dates
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"), // null for indeterminate contracts
    probationPeriodDays: integer("probation_period_days"), // 30, 60, 90, 180 days
    signatureDate: timestamp("signature_date"),

    // Compensation
    baseSalary: integer("base_salary").notNull(), // Daily salary in cents
    monthlySalary: integer("monthly_salary"), // Calculated monthly salary
    weeklySalary: integer("weekly_salary"), // Calculated weekly salary
    currency: text("currency").default('MXN'),

    // Task 10 plan-aguinaldo: salario REAL recibido por el empleado, en centavos
    // diarios (incluye la parte que se paga fuera de nómina). La parte en
    // efectivo es DERIVADA (`effective − baseSalary`) y jamás se captura por
    // separado. NULL o igual a `baseSalary` = empleado FORMAL: todo el sistema
    // (nómina, CFDI, finiquito, costo laboral) se comporta exactamente como hoy.
    effectiveSalaryCents: integer("effective_salary_cents"),

    // Benefits
    hasHealthInsurance: boolean("has_health_insurance").default(false),
    hasLifeInsurance: boolean("has_life_insurance").default(false),
    hasSavingsFund: boolean("has_savings_fund").default(false), // Fondo de ahorro
    hasFoodVouchers: boolean("has_food_vouchers").default(false), // Vales de despensa
    hasTransportationBonus: boolean("has_transportation_bonus").default(false),
    benefitsNotes: text("benefits_notes"),

    // Work Schedule
    workStartTime: text("work_start_time"), // Default start time (e.g., "08:00")
    workEndTime: text("work_end_time"), // Default end time (e.g., "17:00")
    workDays: integer("work_days").array(), // [1,2,3,4,5] = Mon-Fri
    breakDurationMinutes: integer("break_duration_minutes").default(60),

    // Contract Status
    status: text("status").default('ACTIVE'), // ACTIVE, EXPIRED, TERMINATED, RENEWED
    renewalDate: timestamp("renewal_date"), // When contract needs renewal
    autoRenew: boolean("auto_renew").default(false),

    // Document Reference
    contractDocumentId: uuid("contract_document_id"), // Links to employee_documents.id

    // Approval
    approvedBy: text("approved_by"), // HR/Manager who approved
    approvedAt: timestamp("approved_at"),

    // Notes
    terms: text("terms"), // Special terms and conditions
    notes: text("notes"),

    // Audit
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Salary History
export const salaryHistory = pgTable("salary_history", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    contractId: uuid("contract_id").references(() => employeeContracts.id),

    // Salary Details
    previousSalary: integer("previous_salary"), // Previous salary in cents
    newSalary: integer("new_salary").notNull(), // New salary in cents
    percentageChange: integer("percentage_change"), // Percentage increase/decrease

    // Change Reason
    changeType: text("change_type").notNull(), // ANNUAL_RAISE, PROMOTION, ADJUSTMENT, CORRECTION
    reason: text("reason"), // Detailed reason
    effectiveDate: timestamp("effective_date").notNull(),

    // Approval
    approvedBy: text("approved_by").notNull(), // User ID of approver
    approvedAt: timestamp("approved_at").defaultNow().notNull(),

    // Documentation
    documentId: uuid("document_id"), // Links to employee_documents.id if applicable
    notes: text("notes"),

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Employee Audit Trail
export const employeeAuditLogs = pgTable("employee_audit_logs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id), // Employee affected

    // Action Details
    action: auditActionEnum("action").notNull(), // CREATE, UPDATE, DELETE, VIEW, etc.
    entityType: text("entity_type").notNull(), // PROFILE, CONTRACT, SALARY, DOCUMENT, etc.
    entityId: text("entity_id"), // ID of the entity affected

    // Change Tracking
    fieldName: text("field_name"), // Which field was changed
    oldValue: jsonb("old_value"), // Previous value
    newValue: jsonb("new_value"), // New value

    // Context
    performedBy: text("performed_by").notNull(), // User ID who performed the action
    performedAt: timestamp("performed_at").defaultNow().notNull(),
    ipAddress: text("ip_address"), // IP address of the action
    userAgent: text("user_agent"), // Browser/device info
    reason: text("reason"), // Reason for the change

    // Compliance
    isSensitive: boolean("is_sensitive").default(false), // Sensitive data change (salary, personal info)
    requiresApproval: boolean("requires_approval").default(false), // Needs HR approval
    approvedBy: text("approved_by"), // If approval required
    approvedAt: timestamp("approved_at"),

    // Retention
    retentionUntil: timestamp("retention_until"), // Keep audit log until this date

    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Employee Onboarding Checklists
export const employeeOnboarding = pgTable("employee_onboarding", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),

    // Onboarding Status
    status: text("status").default('IN_PROGRESS'), // IN_PROGRESS, COMPLETED, CANCELLED
    startDate: timestamp("start_date").notNull(), // When onboarding started
    targetEndDate: timestamp("target_end_date"), // When onboarding should complete
    completedDate: timestamp("completed_date"), // When actually completed

    // Assigned Buddy/Mentor
    assignedBuddyId: text("assigned_buddy_id"), // User ID of onboarding buddy
    assignedMentorId: text("assigned_mentor_id"), // User ID of mentor

    // Progress Tracking
    totalSteps: integer("total_steps").default(0),
    completedSteps: integer("completed_steps").default(0),
    progressPercentage: integer("progress_percentage").default(0), // 0-100

    // Notes
    notes: text("notes"),
    hrNotes: text("hr_notes"), // Internal HR notes

    // Audit
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Onboarding Steps
export const onboardingSteps = pgTable("onboarding_steps", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    onboardingId: uuid("onboarding_id").notNull().references(() => employeeOnboarding.id),

    // Step Details
    stepName: text("step_name").notNull(), // e.g., "Upload ID", "Sign Contract", "Safety Training"
    stepCategory: text("step_category").notNull(), // DOCUMENTS, TRAINING, SETUP, COMPLIANCE, ORIENTATION
    description: text("description"),
    assignedTo: text("assigned_to"), // User ID responsible for this step

    // Status
    status: onboardingStepStatusEnum("status").default('PENDING'),
    dueDate: timestamp("due_date"),
    completedDate: timestamp("completed_date"),
    completedBy: text("completed_by"), // User ID who completed

    // Documentation
    requiredDocumentId: uuid("required_document_id"), // Links to employee_documents.id if applicable
    notes: text("notes"),

    // Dependencies
    dependsOnStepId: uuid("depends_on_step_id"), // Self-reference to another step

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Employee Offboarding
export const employeeOffboarding = pgTable("employee_offboarding", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),

    // Offboarding Details
    reason: offboardingReasonEnum("reason").notNull(),
    reasonDetails: text("reason_details"), // Additional context

    // Dates
    resignationDate: timestamp("resignation_date"), // When employee notified
    lastWorkingDay: timestamp("last_working_day").notNull(),
    finalPayDate: timestamp("final_pay_date"), // When final payment processed

    // Financial Settlement
    accruedVacationDays: integer("accrued_vacation_days").default(0), // Days owed
    vacationPay: integer("vacation_pay").default(0), // Payment for accrued vacation in cents
    seniorityBonus: integer("seniority_bonus").default(0), // Prima de antigüedad if applicable
    severancePay: integer("severance_pay").default(0), // Severance if terminated
    finalPayAmount: integer("final_pay_amount").default(0), // Total final payment
    deductions: integer("deductions").default(0), // Any deductions
    currency: text("currency").default('MXN'),

    // Asset Return
    assetsToReturn: jsonb("assets_to_return"), // List of assets (laptop, uniform, keys, etc.)
    assetsReturned: boolean("assets_returned").default(false),
    assetsReturnDate: timestamp("assets_return_date"),
    assetsNotes: text("assets_notes"),

    // Exit Interview
    exitInterviewCompleted: boolean("exit_interview_completed").default(false),
    exitInterviewDate: timestamp("exit_interview_date"),
    exitInterviewNotes: text("exit_interview_notes"),
    conductedBy: text("conducted_by"), // User ID who conducted interview

    // Compliance
    benefitsSettled: boolean("benefits_settled").default(false),
    socialSecurityCancelled: boolean("social_security_cancelled").default(false),
    documentsArchived: boolean("documents_archived").default(false),
    accessRevoked: boolean("access_revoked").default(false),
    accessRevokedDate: timestamp("access_revoked_date"),

    // Status
    status: text("status").default('IN_PROGRESS'), // IN_PROGRESS, PENDING_FINAL_PAY, COMPLETED, CANCELLED
    completedDate: timestamp("completed_date"),

    // Approval
    approvedBy: text("approved_by"), // HR/Manager approval
    approvedAt: timestamp("approved_at"),

    // Notes
    hrNotes: text("hr_notes"), // Internal HR notes
    notes: text("notes"),

    // Audit
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Employee Benefits Tracking
export const employeeBenefits = pgTable("employee_benefits", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // Benefit Details
    benefitType: text("benefit_type").notNull(), // HEALTH_INSURANCE, LIFE_INSURANCE, SAVINGS_FUND, FOOD_VOUCHERS, etc.
    provider: text("provider"), // Insurance company, bank, etc.
    policyNumber: text("policy_number"),
    coverageAmount: integer("coverage_amount"), // In cents

    // Status
    isActive: boolean("is_active").default(true),
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"), // When benefit expires

    // Employee Contribution
    employeeContribution: integer("employee_contribution").default(0), // Monthly in cents
    employerContribution: integer("employer_contribution").default(0), // Monthly in cents

    // Beneficiaries
    beneficiaries: jsonb("beneficiaries"), // Array of beneficiary objects

    // Documentation
    documentId: uuid("document_id"), // Links to employee_documents.id

    // Notes
    notes: text("notes"),

    // Audit
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Employee Training & Certifications
export const employeeTraining = pgTable("employee_training", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // Training Details
    trainingName: text("training_name").notNull(),
    trainingType: text("training_type").notNull(), // MANDATORY, SAFETY, SKILL_DEVELOPMENT, COMPLIANCE, CERTIFICATION
    provider: text("provider"), // Who provided the training
    instructor: text("instructor"),

    // Dates
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date"),
    completionDate: timestamp("completion_date"),
    expirationDate: timestamp("expiration_date"), // For certifications that expire

    // Status
    status: text("status").default('IN_PROGRESS'), // IN_PROGRESS, COMPLETED, EXPIRED, CANCELLED
    grade: text("grade"), // Grade/score if applicable
    passed: boolean("passed"), // Whether employee passed

    // Certification
    certificationNumber: text("certification_number"),
    issuingAuthority: text("issuing_authority"),
    isMandatory: boolean("is_mandatory").default(false), // Required for compliance

    // Documentation
    certificateDocumentId: uuid("certificate_document_id"), // Links to employee_documents.id

    // Cost
    cost: integer("cost").default(0), // Training cost in cents
    companyPaid: boolean("company_paid").default(true),

    // Notes
    notes: text("notes"),

    // Audit
    createdBy: text("created_by").notNull(),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Vacation Accrual Tracking
export const vacationAccruals = pgTable("vacation_accruals", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // Accrual Period
    year: integer("year").notNull(), // Year of accrual
    month: integer("month"), // Month of accrual (1-12), null for annual

    // Days Calculation
    daysAccrued: integer("days_accrued").notNull(), // Days earned in this period
    daysTaken: integer("days_taken").default(0), // Days already used
    daysBalance: integer("days_balance").notNull(), // Remaining days

    // Seniority-based calculation
    yearsOfService: integer("years_of_service").notNull(), // Years at company
    applicableLawDays: integer("applicable_law_days").notNull(), // Days per LFT based on seniority

    // Period
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),

    // Status
    isProcessed: boolean("is_processed").default(false), // Has been processed by payroll
    processedAt: timestamp("processed_at"),

    // Notes
    notes: text("notes"),

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// =====================================================
// EMPLOYEE RECORD MANAGEMENT SYSTEM - END
// =====================================================

// =====================================================
// PHASE 2: ADVANCED HR FEATURES
// =====================================================

// Performance Review Enums
export const performanceReviewTypeEnum = pgEnum("performance_review_type", ['SELF', 'MANAGER', 'PEER', '360']);
export const performanceReviewStatusEnum = pgEnum("performance_review_status", ['DRAFT', 'IN_PROGRESS', 'COMPLETED', 'SUBMITTED']);
export const performanceGoalStatusEnum = pgEnum("performance_goal_status", ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);
export const performanceCategoryEnum = pgEnum("performance_category", ['TECHNICAL', 'SOFT_SKILLS', 'LEADERSHIP', 'COMMUNICATION', 'PROBLEM_SOLVING', 'TEAMWORK']);

// Leave Management Enums
export const leaveRequestStatusEnum = pgEnum("leave_request_status", ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED']);

// Performance Reviews Table
export const performanceReviews = pgTable("performance_reviews", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id), // Employee being reviewed
    reviewerId: text("reviewer_id").notNull().references(() => users.id), // Who is doing the review
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    
    // Review Configuration
    reviewType: performanceReviewTypeEnum("review_type").notNull(),
    reviewPeriod: text("review_period").notNull(), // e.g., "2026-Q1", "2026-H1", "2026-ANNUAL"
    reviewDate: timestamp("review_date").notNull().defaultNow(),
    
    // Status
    status: performanceReviewStatusEnum("status").notNull().default('DRAFT'),
    
    // Assessment
    // 1-5 with one decimal: the weighted criteria average is rarely a whole
    // number, and `integer` rejected it at the Postgres input boundary.
    overallRating: numeric("overall_rating", { precision: 2, scale: 1, mode: "number" }),
    strengths: text("strengths"),
    areasForImprovement: text("areas_for_improvement"),
    goals: jsonb("goals"), // [{ goal, target, deadline }]
    achievements: jsonb("achievements"),
    developmentPlan: text("development_plan"),
    comments: text("comments"),
    
    // Timestamps
    submittedAt: timestamp("submitted_at"),
    completedAt: timestamp("completed_at"),
    
    // Audit
    createdBy: text("created_by"),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Performance Review Criteria Table
export const performanceReviewCriteria = pgTable("performance_review_criteria", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    
    // Criteria Details
    name: text("name").notNull(),
    description: text("description"),
    category: performanceCategoryEnum("category").notNull(),
    weight: integer("weight").default(1), // 1-10
    
    // Status
    isActive: boolean("is_active").default(true),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Performance Review Responses Table
export const performanceReviewResponses = pgTable("performance_review_responses", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    reviewId: uuid("review_id").notNull().references(() => performanceReviews.id),
    criteriaId: uuid("criteria_id").notNull().references(() => performanceReviewCriteria.id),
    
    // Response
    rating: integer("rating").notNull(), // 1-5
    comments: text("comments"),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Performance Goals Table
export const performanceGoals = pgTable("performance_goals", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    
    // Goal Details
    title: text("title").notNull(),
    description: text("description"),
    category: text("category"),
    
    // Status & Tracking
    status: performanceGoalStatusEnum("status").notNull().default('NOT_STARTED'),
    targetDate: timestamp("target_date"),
    completedDate: timestamp("completed_date"),
    
    // Metrics
    metrics: jsonb("metrics"), // Custom metrics for tracking progress
    
    // Audit
    createdBy: text("created_by"),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Leave Types Table
export const leaveTypes = pgTable("leave_types", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    
    // Leave Configuration
    name: text("name").notNull(), // VACATION, SICK_LEAVE, PERSONAL, MATERNITY, PATERNITY, etc.
    description: text("description"),
    isPaid: boolean("is_paid").default(true),
    requiresDocumentation: boolean("requires_documentation").default(false),
    maxDaysPerYear: integer("max_days_per_year"),
    accrualRate: integer("accrual_rate"), // Days per year
    
    // Status
    isActive: boolean("is_active").default(true),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Leave Requests Table
export const leaveRequests = pgTable("leave_requests", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    leaveTypeId: uuid("leave_type_id").notNull().references(() => leaveTypes.id),
    
    // Leave Period
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date").notNull(),
    totalDays: integer("total_days").notNull(),
    
    // Request Details
    reason: text("reason").notNull(),
    status: leaveRequestStatusEnum("status").notNull().default('PENDING'),
    
    // Supporting Documentation
    supportingDocumentId: uuid("supporting_document_id"), // Links to employeeDocuments.id
    
    // Approval Workflow
    requestedAt: timestamp("requested_at").notNull().defaultNow(),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at"),
    rejectedBy: text("rejected_by"),
    rejectedAt: timestamp("rejected_at"),
    rejectionReason: text("rejection_reason"),
    
    // Audit
    createdBy: text("created_by"),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Immutable vacation-history openings. Corrections append a successor stream.
export const vacationHistoryStreams = pgTable("vacation_history_streams", {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    userId: text("user_id").notNull().references(() => users.id),
    predecessorId: uuid("predecessor_id"),
    coverageFrom: date("coverage_from").notNull(),
    coverageThrough: date("coverage_through").notNull(),
    sourceReference: text("source_reference").notNull(),
    reason: text("reason").notNull(),
    actorId: text("actor_id").notNull().references(() => users.id),
    idempotencyKey: text("idempotency_key").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, precision: 3 }).defaultNow().notNull(),
    recordVersion: bigint("record_version", { mode: "bigint" }).default(sql`0`).notNull(),
}, t => [
    unique("vacation_history_stream_identity").on(t.id, t.companyId, t.userId),
    uniqueIndex("vacation_history_stream_key").on(t.companyId, t.userId, t.idempotencyKey),
    uniqueIndex("vacation_history_stream_root").on(t.companyId, t.userId).where(sql`${t.predecessorId} IS NULL`),
    uniqueIndex("vacation_history_stream_successor").on(t.predecessorId).where(sql`${t.predecessorId} IS NOT NULL`),
    foreignKey({ name: "vacation_history_stream_predecessor", columns: [t.predecessorId, t.companyId, t.userId],
        foreignColumns: [t.id, t.companyId, t.userId] }),
    check("vacation_history_stream_dates", sql`isfinite(${t.coverageFrom}) AND isfinite(${t.coverageThrough}) AND ${t.coverageFrom} <= ${t.coverageThrough}`),
    check("vacation_history_stream_source", sql`length(btrim(${t.sourceReference})) BETWEEN 1 AND 1000 AND length(btrim(${t.reason})) BETWEEN 1 AND 2000 AND length(btrim(${t.idempotencyKey})) BETWEEN 1 AND 128`),
    pgPolicy("vacation_history_stream_read", { for: "select", to: "public", using: sql`public.vacation_history_scope(${t.companyId},${t.userId},'read')` }),
    pgPolicy("vacation_history_stream_insert", { for: "insert", to: "public", withCheck: sql`public.vacation_history_scope(${t.companyId},${t.userId},'grant') AND ${t.actorId}=nullif(current_setting('app.current_actor_id',true),'')` }),
]).enableRLS();

export const vacationHistoryEvents = pgTable("vacation_history_events", {
    id: uuid("id").defaultRandom().primaryKey(),
    streamId: uuid("stream_id").notNull(),
    companyId: uuid("company_id").notNull(),
    userId: text("user_id").notNull(),
    kind: text("kind").notNull(),
    validFrom: date("valid_from"),
    validThrough: date("valid_through"),
    days: integer("days"),
    vacationRequestId: uuid("vacation_request_id").references(() => vacationRequests.id),
    leaveRequestId: uuid("leave_request_id").references(() => leaveRequests.id),
    reversesEventId: uuid("reverses_event_id"),
    sourceReference: text("source_reference").notNull(),
    reason: text("reason").notNull(),
    actorId: text("actor_id").notNull().references(() => users.id),
    idempotencyKey: text("idempotency_key").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true, precision: 3 }).defaultNow().notNull(),
    recordVersion: bigint("record_version", { mode: "bigint" }).default(sql`0`).notNull(),
}, t => [
    unique("vacation_history_event_identity").on(t.id, t.streamId, t.companyId, t.userId),
    foreignKey({ name: "vacation_history_event_stream", columns: [t.streamId, t.companyId, t.userId],
        foreignColumns: [vacationHistoryStreams.id, vacationHistoryStreams.companyId, vacationHistoryStreams.userId] }),
    foreignKey({ name: "vacation_history_event_reversal", columns: [t.reversesEventId, t.streamId, t.companyId, t.userId],
        foreignColumns: [t.id, t.streamId, t.companyId, t.userId] }),
    uniqueIndex("vacation_history_event_key").on(t.streamId, t.idempotencyKey),
    uniqueIndex("vacation_history_event_reversed_once").on(t.reversesEventId).where(sql`${t.reversesEventId} IS NOT NULL`),
    uniqueIndex("vacation_history_vacation_approved_once").on(t.streamId, t.vacationRequestId).where(sql`${t.kind}='APPROVE_REQUEST' AND ${t.vacationRequestId} IS NOT NULL`),
    uniqueIndex("vacation_history_leave_approved_once").on(t.streamId, t.leaveRequestId).where(sql`${t.kind}='APPROVE_REQUEST' AND ${t.leaveRequestId} IS NOT NULL`),
    index("vacation_history_event_cutoff").on(t.companyId, t.userId, t.recordVersion),
    check("vacation_history_event_source", sql`length(btrim(${t.sourceReference})) BETWEEN 1 AND 1000 AND length(btrim(${t.reason})) BETWEEN 1 AND 2000 AND length(btrim(${t.idempotencyKey})) BETWEEN 1 AND 128`),
    check("vacation_history_event_dates", sql`(${t.validFrom} IS NULL AND ${t.validThrough} IS NULL) OR (${t.validFrom} IS NOT NULL AND ${t.validThrough} IS NOT NULL AND isfinite(${t.validFrom}) AND isfinite(${t.validThrough}) AND ${t.validFrom} <= ${t.validThrough})`),
    check("vacation_history_event_shape", sql`
        (${t.kind}='COVERAGE' AND ${t.validFrom} IS NOT NULL AND ${t.days} IS NULL AND ${t.vacationRequestId} IS NULL AND ${t.leaveRequestId} IS NULL AND ${t.reversesEventId} IS NULL) OR
        (${t.kind}='GRANT' AND ${t.validFrom} IS NOT NULL AND ${t.days} IS NOT NULL AND ${t.days}>=0 AND ${t.vacationRequestId} IS NULL AND ${t.leaveRequestId} IS NULL AND ${t.reversesEventId} IS NULL) OR
        (${t.kind}='REVOKE_GRANT' AND ${t.validFrom} IS NULL AND ${t.days} IS NULL AND ${t.vacationRequestId} IS NULL AND ${t.leaveRequestId} IS NULL AND ${t.reversesEventId} IS NOT NULL) OR
        (${t.kind}='APPROVE_REQUEST' AND ${t.validFrom} IS NOT NULL AND ${t.days} IS NOT NULL AND ${t.days}>0 AND ${t.days}=(${t.validThrough}-${t.validFrom}+1) AND ((${t.vacationRequestId} IS NOT NULL)::int+(${t.leaveRequestId} IS NOT NULL)::int)=1 AND ${t.reversesEventId} IS NULL) OR
        (${t.kind}='CANCEL_REQUEST' AND ${t.validFrom} IS NULL AND ${t.days} IS NULL AND ((${t.vacationRequestId} IS NOT NULL)::int+(${t.leaveRequestId} IS NOT NULL)::int)=1 AND ${t.reversesEventId} IS NOT NULL)`),
    pgPolicy("vacation_history_event_read", { for: "select", to: "public", using: sql`public.vacation_history_scope(${t.companyId},${t.userId},'read')` }),
    pgPolicy("vacation_history_event_insert", { for: "insert", to: "public", withCheck: sql`public.vacation_history_scope(${t.companyId},${t.userId},CASE WHEN ${t.kind} IN ('COVERAGE','GRANT','REVOKE_GRANT') THEN 'grant' ELSE 'decision' END) AND ${t.actorId}=nullif(current_setting('app.current_actor_id',true),'')` }),
]).enableRLS();

// Leave Balances Table
export const leaveBalances = pgTable("leave_balances", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    leaveTypeId: uuid("leave_type_id").notNull().references(() => leaveTypes.id),
    year: integer("year").notNull(),
    
    // Balance Tracking
    totalEntitlement: integer("total_entitlement").notNull(), // Total days per year
    used: integer("used").default(0), // Days used
    pending: integer("pending").default(0), // Days pending approval
    balance: integer("balance").notNull(), // Remaining days
    
    // Audit
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Employee Communications Table
export const employeeCommunications = pgTable("employee_communications", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    
    // Communication Details
    communicationType: text("communication_type").notNull(), // MESSAGE, ANNOUNCEMENT, NOTIFICATION
    title: text("title").notNull(),
    content: text("content").notNull(),
    
    // Targeting
    targetType: text("target_type").notNull(), // INDIVIDUAL, DEPARTMENT, BRANCH, COMPANY
    targetIds: jsonb("target_ids"), // Array of user IDs, department IDs, or branch IDs
    targetRoles: jsonb("target_roles"), // Array of roles (e.g., ['GERENTE', 'EMPLEADO'])
    
    // Status
    status: text("status").default('DRAFT'), // DRAFT, SENT, READ
    isPinned: boolean("is_pinned").default(false),
    
    // Delivery
    sentAt: timestamp("sent_at"),
    deliveredVia: jsonb("delivered_via"), // ['EMAIL', 'WHATSAPP', 'IN_APP']
    
    // Read Receipts
    readCount: integer("read_count").default(0),
    totalRecipients: integer("total_recipients").default(0),
    
    // Audit
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Communication Read Receipts Table
export const communicationReadReceipts = pgTable("communication_read_receipts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    communicationId: uuid("communication_id").notNull().references(() => employeeCommunications.id),
    userId: text("user_id").notNull().references(() => users.id),
    readAt: timestamp("read_at").notNull().defaultNow(),
});

// Message Templates Table
export const messageTemplates = pgTable("message_templates", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // Template Details
    name: text("name").notNull(),
    subject: text("subject").notNull(),
    content: text("content").notNull(),
    communicationType: text("communication_type").notNull(), // MESSAGE, ANNOUNCEMENT

    // Variables
    variables: jsonb("variables"), // Array of variable names that can be replaced

    // Status
    isActive: boolean("is_active").default(true),

    // Audit
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// =====================================================
// PHASE 3: PERFORMANCE & ANALYTICS
// =====================================================

// Saved Searches for Employees
export const savedSearches = pgTable("saved_searches", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull().references(() => users.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // Search Configuration
    name: text("name").notNull(),
    description: text("description"),
    searchCriteria: jsonb("search_criteria").notNull(), // { filters, sort, fields, etc. }
    entityType: text("entity_type").notNull().default('EMPLOYEE'), // EMPLOYEE, CONTRACT, etc.

    // Sharing
    isShared: boolean("is_shared").default(false),
    sharedWith: text("shared_with").array(), // Array of user IDs or roles

    // Usage
    usageCount: integer("usage_count").default(0),
    lastUsedAt: timestamp("last_used_at"),

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Report Templates for custom report builder
export const reportTemplates = pgTable("report_templates", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),

    // Report Configuration
    name: text("name").notNull(),
    description: text("description"),
    reportType: text("report_type").notNull(), // STANDARD, CUSTOM, SCHEDULED
    dataSource: text("data_source").notNull(), // employees, contracts, attendance, performance, etc.

    // Configuration
    fields: jsonb("fields").notNull(), // Array of fields to include
    filters: jsonb("filters"), // Filter configuration
    groupBy: jsonb("group_by"), // Grouping configuration
    sortBy: jsonb("sort_by"), // Sorting configuration

    // Scheduling (for scheduled reports)
    schedule: jsonb("schedule"), // { frequency, dayOfWeek, dayOfMonth, time, timezone }
    nextRunAt: timestamp("next_run_at"),
    lastRunAt: timestamp("last_run_at"),
    lastRunStatus: text("last_run_status"), // SUCCESS, FAILED, RUNNING

    // Delivery
    deliveryMethod: text("delivery_method"), // EMAIL, DOWNLOAD, BOTH
    deliveryEmails: text("delivery_emails").array(), // Email addresses for delivery

    // Sharing
    createdBy: text("created_by").notNull(),
    isPublic: boolean("is_public").default(false), // Visible to all users in company
    sharedWith: text("shared_with").array(), // Array of user IDs or roles

    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Report Execution History
export const reportExecutionHistory = pgTable("report_execution_history", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    templateId: uuid("template_id").references(() => reportTemplates.id),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // Execution Details
    reportType: text("report_type").notNull(), // STANDARD, CUSTOM
    dataSource: text("data_source").notNull(),
    executedBy: text("executed_by").notNull(), // User ID
    executedAt: timestamp("executed_at").defaultNow().notNull(),

    // Configuration
    filters: jsonb("filters"),
    fields: jsonb("fields"),

    // Results
    status: text("status").notNull(), // RUNNING, SUCCESS, FAILED
    rowCount: integer("row_count"),
    fileSize: integer("file_size"), // In bytes
    fileUrl: text("file_url"), // URL to generated report file
    fileKey: text("file_key"), // Storage key for cleanup

    // Performance
    durationMs: integer("duration_ms"), // Execution time in milliseconds
    errorMessage: text("error_message"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// Psychosocial Surveys (NOM-035 Real Data)
export const psychosocialRiskLevelEnum = pgEnum("psychosocial_risk_level", ['MINIMO', 'BAJO', 'MEDIO', 'ALTO', 'MUY_ALTO']);

export const psychosocialSurveys = pgTable("psychosocial_surveys", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    
    // NOM-035 Psychosocial Risk Factors (scores 0-100, higher = more risk)
    entornoOrganizacional: integer("entorno_organizacional").notNull().default(0),
    cargasTrabajo: integer("cargas_trabajo").notNull().default(0),
    liderazgo: integer("liderazgo").notNull().default(0),
    comunicacion: integer("comunicacion").notNull().default(0),
    desarrolloProfesional: integer("desarrollo_profesional").notNull().default(0),
    climaLaboral: integer("clima_laboral").notNull().default(0),
    
    // Calculated fields
    overallScore: integer("overall_score").notNull().default(0),
    riskLevel: psychosocialRiskLevelEnum("risk_level").notNull().default('MINIMO'),
    
    // Raw survey responses
    responses: jsonb("responses").default(sql`'[]'::jsonb`), // Array of { question, score, category }
    
    // Metadata
    surveyVersion: text("survey_version").default('v1'),
    completedAt: timestamp("completed_at"),
    isComplete: boolean("is_complete").default(false),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Compliance Alerts (auto-generated)
export const complianceAlertTypeEnum = pgEnum("compliance_alert_type", [
    'LOW_SCORE', 'MISSED_DEADLINE', 'MISSING_WORKFLOW', 'EXPIRED_DOCUMENT', 'NON_COMPLIANCE'
]);
export const complianceAlertStatusEnum = pgEnum("compliance_alert_status", [
    'ACTIVE', 'ACKNOWLEDGED', 'RESOLVED', 'DISMISSED'
]);

export const complianceAlerts = pgTable("compliance_alerts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id"),
    
    // Alert details
    alertType: complianceAlertTypeEnum("alert_type").notNull(),
    severity: incidentSeverityEnum("severity").notNull(),
    status: complianceAlertStatusEnum("status").default('ACTIVE').notNull(),
    
    title: text("title").notNull(),
    description: text("description"),
    
    // Context
    complianceType: text("compliance_type"), // NOM-251, NOM-035, LABOR_LAW
    workflowTemplateId: uuid("workflow_template_id"),
    currentScore: integer("current_score"),
    threshold: integer("threshold"),
    
    // Resolution
    acknowledgedBy: text("acknowledged_by"),
    acknowledgedAt: timestamp("acknowledged_at"),
    resolvedBy: text("resolved_by"),
    resolvedAt: timestamp("resolved_at"),
    resolutionNotes: text("resolution_notes"),
    
    // Audit
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const employeeTrainingRecords = pgTable("employee_training_records", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    userId: text("user_id").notNull(),
    companyId: uuid("company_id").notNull(),
    courseName: text("course_name").notNull(), // "Prácticas Higiénicas NOM-251"
    completedAt: timestamp("completed_at").defaultNow().notNull(),
    score: integer("score").notNull(),
    certificateUrl: text("certificate_url"),
    status: text("status").default('ACTIVE'), // ACTIVE, EXPIRED
    expiresAt: timestamp("expires_at").notNull(),
});

// KPI Snapshot Logs Table
export const kpiSnapshotLogs = pgTable("kpi_snapshot_logs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id"),
    snapshotType: text("snapshot_type").notNull(), // DAILY | WEEKLY | MONTHLY
    snapshotDate: timestamp("snapshot_date").notNull(),
    metrics: jsonb("metrics").notNull(), // { kpiId: value, ... }
    periodStart: timestamp("period_start"),
    periodEnd: timestamp("period_end"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const discrepancyTypeEnum = pgEnum("discrepancy_type", ['NONE', 'QUANTITY', 'PRICE', 'QUALITY', 'SUBSTITUTION']);

export const receivingReports = pgTable("receiving_reports", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    supplierId: uuid("supplier_id"),
    purchaseOrderId: uuid("purchase_order_id"),
    receivedBy: text("received_by").notNull(),
    receivedAt: timestamp("received_at").defaultNow().notNull(),
    notes: text("notes"),
    discrepancyNotes: text("discrepancy_notes"),
    /** Folio/número de la factura o remisión física del proveedor, capturado
     *  por quien recibe. Permite conciliar automáticamente el CFDI cuando
     *  llegue después (match por folio + proveedor). */
    invoiceNumber: text("invoice_number"),
    signatureUrl: text("signature_url"),
    photoUrls: jsonb("photo_urls"),
    /** Clave de idempotencia del cliente/consumidor (API manual o extractor de
     *  workflow). Un reenvío o reintento con la misma clave devuelve la
     *  recepción ya creada en vez de volver a crear lote, movimiento y avance de
     *  OC. Nullable: las recepciones legacy y las que no la envían no la usan. */
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
    // Unicidad por empresa: el reenvío del mismo actor/instancia choca con la
    // fila existente (23505) y se traduce a replay, no a duplicado. Postgres
    // trata los NULL como distintos, así que convive con recepciones sin clave.
    uniqueIndex("receiving_reports_company_idempotency_idx").on(table.companyId, table.idempotencyKey),
]);

export const receivingReportItems = pgTable("receiving_report_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    receivingReportId: uuid("receiving_report_id").notNull(),
    itemId: uuid("item_id").notNull(),
    orderedQuantity: numeric("ordered_quantity", { precision: 12, scale: 4 }),
    receivedQuantity: numeric("received_quantity", { precision: 12, scale: 4 }).notNull(),
    unitCost: integer("unit_cost"),
    lineTotal: integer("line_total"),
    discrepancyType: discrepancyTypeEnum("discrepancy_type").default('NONE').notNull(),
    discrepancyQty: numeric("discrepancy_qty", { precision: 12, scale: 4 }).default("0"),
    discrepancyNotes: text("discrepancy_notes"),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Adding manual reference definitions where appropriate for clarity or Drizzle query API
export const accountRelations = {
    user: foreignKey({
        columns: [account.userId],
        foreignColumns: [users.id],
    })
}

export const sessionsRelations = {
    user: foreignKey({
        columns: [sessions.userId],
        foreignColumns: [users.id],
    })
}

export const recipes = pgTable("recipes", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    baseYield: numeric("base_yield", { precision: 10, scale: 2 }).notNull().default("1.00"),
    unit: text("unit").notNull().default("PORTION"),
    // Etiquetas libres por receta (p.ej. "receta_activa"). Mismo patrón que
    // `inventory_items.tags`: filtro de los pasos dinámicos de workflow con
    // `metadata.dynamicSource = { entity: 'recipe' }` (T15).
    tags: jsonb("tags").default(sql`'[]'::jsonb`),
    /**
     * Task 4 (loteprod §6.4): ventana máxima que el producto puede estar en línea
     * después de producirse (pollo 30 min, hamburguesa armada 10 min). Null = la
     * receta no maneja hold time; la producción sigue funcionando igual.
     */
    holdTimeMinutes: integer("hold_time_minutes"),
    /**
     * INV-REM-12: insumo de salida para sub-recetas/semi-elaborados en clientes
     * con `tenant_operating_config.food_production` en `COCINA_CENTRAL` o `MIXTO`.
     * Null = platillo final que no genera lote de salida en inventario.
     */
    outputItemId: uuid("output_item_id"),
    calculatedCost: integer("calculated_cost").default(0).notNull(), // in cents
    priceSelling: integer("price_selling").default(0).notNull(), // in cents
    foodCostPercentage: numeric("food_cost_percentage", { precision: 5, scale: 2 }).default("0.00").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
    unique("recipe_identity_company_unique").on(table.id, table.companyId),
    pgPolicy("sale_recipe_catalog_tenant", { for: "select", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid` }),
]).enableRLS();

export const recipeItems = pgTable("recipe_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    recipeId: uuid("recipe_id").notNull(),
    itemId: uuid("item_id").notNull(),
    quantity: numeric("quantity", { precision: 10, scale: 4 }).notNull(),
    unit: text("unit").notNull(),
    isSubRecipe: boolean("is_sub_recipe").default(false).notNull(),
    yieldPercent: integer("yield_percent").default(100), // 0-100, overrides item default if set
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => [
    pgPolicy("sale_recipe_line_catalog_tenant", { for: "select", to: "public",
        using: sql`EXISTS (SELECT 1 FROM public.recipes r WHERE r.id = ${table.recipeId}
            AND r.company_id = nullif(current_setting('app.current_company_id', true), '')::uuid)` }),
]).enableRLS();

// Versionado histórico de fichas técnicas de recetas (Módulo 1.2.2)
export const recipeVersions = pgTable("recipe_versions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id, { onDelete: 'cascade' }),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    versionNumber: integer("version_number").notNull(),
    
    // Snapshot inmutable de la ficha
    name: text("name").notNull(),
    description: text("description"),
    baseYield: numeric("base_yield", { precision: 10, scale: 2 }).notNull(),
    unit: text("unit").notNull(),
    holdTimeMinutes: integer("hold_time_minutes"),
    calculatedCost: integer("calculated_cost").notNull(), // in cents
    priceSelling: integer("price_selling").notNull(), // in cents
    foodCostPercentage: numeric("food_cost_percentage", { precision: 5, scale: 2 }).notNull(),
    
    // Array inmutable de ingredientes al momento de la versión
    itemsSnapshot: jsonb("items_snapshot").notNull(),
    
    changeReason: text("change_reason"),
    changedBy: text("changed_by").references(() => users.id),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
    recipeVersionsIdx: index("recipe_versions_recipe_idx").on(table.recipeId, table.versionNumber),
    recipeVersionIdentityScope: unique("recipe_version_identity_scope_unique").on(table.id, table.recipeId, table.companyId),
    recipeVersionTenant: pgPolicy("recipe_version_reader_tenant", { for: "select", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid` }),
})).enableRLS();

/** INV-02: publicación inmutable; no modifica fichas ni revisiones históricas. */
export const recipeConsumptionPolicies = pgTable("recipe_consumption_policies", {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    recipeId: uuid("recipe_id").notNull(),
    recipeVersionId: uuid("recipe_version_id").notNull(),
    effectiveFrom: date("effective_from").notNull(),
    mode: text("mode").$type<"INGREDIENTS_ON_SALE" | "FINISHED_PRODUCT_ON_SALE">().notNull(),
    inventoryItemId: uuid("inventory_item_id"),
    unit: text("unit"),
    publishedBy: text("published_by").notNull(),
    reason: text("reason").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
    const scope = sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid`;
    return [
        unique("recipe_consumption_policy_start_unique").on(table.companyId, table.recipeId, table.effectiveFrom),
        unique("recipe_consumption_policy_version_unique").on(table.recipeVersionId),
        foreignKey({ name: "recipe_consumption_policy_recipe_scope_fk", columns: [table.recipeId, table.companyId],
            foreignColumns: [recipes.id, recipes.companyId] }),
        foreignKey({ name: "recipe_consumption_policy_version_scope_fk", columns: [table.recipeVersionId, table.recipeId, table.companyId],
            foreignColumns: [recipeVersions.id, recipeVersions.recipeId, recipeVersions.companyId] }),
        foreignKey({ name: "recipe_consumption_policy_item_scope_fk", columns: [table.inventoryItemId, table.companyId],
            foreignColumns: [inventoryItems.id, inventoryItems.companyId] }),
        check("recipe_consumption_policy_mode_check", sql`(
            (${table.mode} = 'INGREDIENTS_ON_SALE' AND ${table.inventoryItemId} IS NULL AND ${table.unit} IS NULL)
            OR (${table.mode} = 'FINISHED_PRODUCT_ON_SALE' AND ${table.inventoryItemId} IS NOT NULL
                AND ${table.unit} IS NOT NULL AND length(${table.unit}) > 0 AND ${table.unit} = btrim(${table.unit}))) IS TRUE`),
        check("recipe_consumption_policy_day_check", sql`${table.effectiveFrom} BETWEEN '0001-01-01'::date AND '9999-12-31'::date`),
        check("recipe_consumption_policy_actor_check", sql`${table.publishedBy} = btrim(${table.publishedBy}) AND length(${table.publishedBy}) BETWEEN 1 AND 256`),
        check("recipe_consumption_policy_reason_check", sql`${table.reason} = btrim(${table.reason}) AND length(${table.reason}) BETWEEN 1 AND 1000`),
        pgPolicy("recipe_consumption_policy_tenant", { for: "all", to: "public", using: scope, withCheck: scope }),
    ];
}).enableRLS();

export const salesEntries = pgTable("sales_entries", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    recipeId: uuid("recipe_id").notNull(),
    quantitySold: numeric("quantity_sold", { precision: 10, scale: 2 }).notNull(),
    saleDate: timestamp("sale_date").defaultNow().notNull(),
    totalRevenue: integer("total_revenue").default(0).notNull(), // in cents
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    // AD-4 (plan-inventario-desconexion T7): reimportar el corte del POS no
    // duplica filas ni consumo teórico. `sale_date` se sella a medianoche del
    // día local de la sucursal por el ingest.
    salesEntryUnique: uniqueIndex("sales_entries_unique_sale").on(
        table.companyId, table.branchId, table.saleDate, table.recipeId
    ),
    saleEntryApplicationTenant: pgPolicy("sale_entry_application_tenant", { for: "all", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
                OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`,
        withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
                OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)
            AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id=${table.branchId} AND b.company_id=${table.companyId})
            AND EXISTS (SELECT 1 FROM public.recipes r WHERE r.id=${table.recipeId} AND r.company_id=${table.companyId})` }),
})).enableRLS();

/** Identidad del origen, independiente del mapeo mutable producto → receta. */
export const salesConsumptionIdentities = pgTable("sales_consumption_identities", {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    source: text("source").notNull(),
    productKey: text("product_key").notNull(),
    saleDay: date("sale_day").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
    const scope = sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
          OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`;
    return [
        unique("sale_cons_identity_key_unique").on(table.companyId, table.branchId, table.source, table.productKey, table.saleDay),
        unique("sale_cons_identity_scope_unique").on(table.id, table.companyId, table.branchId),
        check("sale_cons_identity_source_check", sql`${table.source} ~ '^[a-z0-9][a-z0-9._:-]{0,63}$'`),
        check("sale_cons_identity_product_check", sql`${table.productKey} = btrim(${table.productKey}) AND length(${table.productKey}) BETWEEN 1 AND 256`),
        check("sale_cons_identity_day_check", sql`${table.saleDay} BETWEEN '0001-01-01'::date AND '9999-12-31'::date`),
        pgPolicy("sale_cons_identity_tenant", { for: "all", to: "public", using: scope,
            withCheck: sql`${scope} AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id = ${table.branchId} AND b.company_id = ${table.companyId})` }),
    ];
}).enableRLS();

/** Solo hechos aplicados: INV-01.b escribirá venta, movimientos y revisión en una transacción. */
export const salesConsumptionRevisions = pgTable("sales_consumption_revisions", {
    id: uuid("id").defaultRandom().primaryKey(),
    identityId: uuid("identity_id").notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    revision: integer("revision").notNull(),
    previousRevision: integer("previous_revision"),
    previousQuantitySold: numeric("previous_quantity_sold", { precision: 10, scale: 2 }).notNull(),
    quantitySold: numeric("quantity_sold", { precision: 10, scale: 2 }).notNull(),
    /** NULL conserva ingreso histórico desconocido; el writer nuevo exige centavos explícitos. */
    totalRevenue: integer("total_revenue"),
    recipeId: uuid("recipe_id").notNull().references(() => recipes.id),
    recipeSnapshot: jsonb("recipe_snapshot").$type<SaleRecipeSnapshot>().notNull(),
    allocations: jsonb("allocations").$type<AppliedSaleAllocation[]>().notNull(),
    movementRefs: jsonb("movement_refs").$type<SaleConsumptionMovement[]>().notNull(),
    recordedBy: text("recorded_by").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
    const scope = sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
          OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`;
    return [
        unique("sale_cons_revision_unique").on(table.identityId, table.revision),
        unique("sale_cons_revision_quantity_unique").on(table.identityId, table.revision, table.quantitySold),
        foreignKey({ name: "sale_cons_revision_identity_scope_fk", columns: [table.identityId, table.companyId, table.branchId],
            foreignColumns: [salesConsumptionIdentities.id, salesConsumptionIdentities.companyId, salesConsumptionIdentities.branchId] }),
        // La FK enlaza también la cantidad previa: ni saltos ni un antes inventado.
        foreignKey({ name: "sale_cons_revision_previous_fk", columns: [table.identityId, table.previousRevision, table.previousQuantitySold],
            foreignColumns: [table.identityId, table.revision, table.quantitySold] }),
        check("sale_cons_revision_chain_check", sql`${table.revision} >= 1 AND (
            (${table.revision} = 1 AND ${table.previousRevision} IS NULL AND ${table.previousQuantitySold} = 0)
            OR (${table.revision} > 1 AND ${table.previousRevision} IS NOT NULL AND ${table.previousRevision} = ${table.revision} - 1))`),
        check("sale_cons_revision_quantity_check", sql`${table.quantitySold} >= 0 AND ${table.previousQuantitySold} >= 0`),
          check("sale_cons_revision_revenue_check", sql`${table.totalRevenue} IS NULL OR ${table.totalRevenue} >= 0`),
        check("sale_cons_revision_actor_check", sql`${table.recordedBy} = btrim(${table.recordedBy}) AND length(${table.recordedBy}) > 0`),
        check("sale_cons_revision_snapshot_check", sql`(jsonb_typeof(${table.recipeSnapshot}) = 'object'
            AND ${table.recipeSnapshot}->>'schemaVersion' = '1'
            AND ${table.recipeSnapshot}->>'recipeId' = ${table.recipeId}::text
            AND length(${table.recipeSnapshot}->>'versionKey') BETWEEN 1 AND 128
            AND jsonb_typeof(${table.recipeSnapshot}->'definition') = 'object') IS TRUE`),
        check("sale_cons_revision_allocations_check", sql`jsonb_typeof(${table.allocations}) = 'array' AND jsonb_typeof(${table.movementRefs}) = 'array'`),
        pgPolicy("sale_cons_revision_tenant", { for: "all", to: "public", using: scope,
            withCheck: sql`${scope} AND EXISTS (SELECT 1 FROM public.recipes r WHERE r.id = ${table.recipeId} AND r.company_id = ${table.companyId})` }),
    ];
}).enableRLS();

/** Expediente inmutable. Persistir un registro no acredita pruebas ni autoriza recuperar stock. */
export const saleRecoveryProposals = pgTable("sale_recovery_proposals", {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    legacySaleId: uuid("legacy_sale_id").notNull().references(() => salesEntries.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    proposalHash: text("proposal_hash").notNull(),
    stateHash: text("state_hash").notNull(),
    requestedBy: text("requested_by").notNull(),
    reason: text("reason").notNull(),
    proposal: jsonb("proposal").$type<import("../services/sale-recovery-review").PreparedSaleRecoveryReview["proposal"]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
    const scope = sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
            OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`;
    return [
        unique("sale_recovery_idempotency_unique").on(table.companyId, table.idempotencyKey),
        unique("sale_recovery_review_target_unique").on(table.id, table.companyId, table.branchId, table.proposalHash, table.stateHash, table.requestedBy),
        index("sale_recovery_legacy_idx").on(table.companyId, table.branchId, table.legacySaleId),
        check("sale_recovery_hashes_check", sql`${table.proposalHash} ~ '^[a-f0-9]{64}$' AND ${table.stateHash} ~ '^[a-f0-9]{64}$'`),
        check("sale_recovery_request_check", sql`${table.requestedBy} = btrim(${table.requestedBy}) AND length(${table.requestedBy}) BETWEEN 1 AND 256
            AND ${table.reason} = btrim(${table.reason}) AND length(${table.reason}) BETWEEN 1 AND 2000`),
        check("sale_recovery_envelope_check", sql`(jsonb_typeof(${table.proposal}) = 'object'
            AND ${table.proposal}->'identity'->>'companyId' = ${table.companyId}::text
            AND ${table.proposal}->'identity'->>'branchId' = ${table.branchId}::text
            AND ${table.proposal}->'legacy'->>'id' = ${table.legacySaleId}::text
            AND ${table.proposal}->>'requestedBy' = ${table.requestedBy}
            AND ${table.proposal}->>'idempotencyKey' = ${table.idempotencyKey}::text
            AND ${table.proposal}->>'reason' = ${table.reason}
            AND jsonb_typeof(${table.proposal}->'evidence') = 'array'
            AND jsonb_array_length(${table.proposal}->'evidence') BETWEEN 3 AND 100) IS TRUE`),
        pgPolicy("sale_recovery_proposal_tenant", { for: "all", to: "public", using: scope,
            withCheck: sql`${scope} AND EXISTS (SELECT 1 FROM public.sales_entries s WHERE s.id=${table.legacySaleId}
                AND s.company_id=${table.companyId} AND s.branch_id=${table.branchId})
                AND EXISTS (SELECT 1 FROM public.branches b WHERE b.id=${table.branchId} AND b.company_id=${table.companyId})` }),
    ];
}).enableRLS();

/** Decisión única ligada al expediente exacto. El servicio debe resolver el rol real del servidor. */
export const saleRecoveryDecisions = pgTable("sale_recovery_decisions", {
    id: uuid("id").defaultRandom().primaryKey(),
    proposalId: uuid("proposal_id").notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    proposalHash: text("proposal_hash").notNull(),
    stateHash: text("state_hash").notNull(),
    requestedBy: text("requested_by").notNull(),
    decision: text("decision", { enum: ["APPROVED", "REJECTED"] }).notNull(),
    decidedBy: text("decided_by").notNull(),
    approverRole: text("approver_role", { enum: ["ADMIN", "OWNER", "SUPER_ADMIN"] }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => {
    const scope = sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
            OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`;
    return [
        unique("sale_recovery_decision_unique").on(table.proposalId),
        foreignKey({ name: "sale_recovery_decision_target_fk", columns: [table.proposalId, table.companyId, table.branchId, table.proposalHash, table.stateHash, table.requestedBy],
            foreignColumns: [saleRecoveryProposals.id, saleRecoveryProposals.companyId, saleRecoveryProposals.branchId, saleRecoveryProposals.proposalHash, saleRecoveryProposals.stateHash, saleRecoveryProposals.requestedBy] }),
        check("sale_recovery_decision_check", sql`${table.decision} IN ('APPROVED','REJECTED') AND ${table.approverRole} IN ('ADMIN','OWNER','SUPER_ADMIN')`),
        check("sale_recovery_reviewer_check", sql`${table.decidedBy} <> ${table.requestedBy} AND ${table.decidedBy} = btrim(${table.decidedBy}) AND length(${table.decidedBy}) BETWEEN 1 AND 256`),
        pgPolicy("sale_recovery_decision_tenant", { for: "all", to: "public", using: scope, withCheck: scope }),
    ];
}).enableRLS();

/** Hecho documental; la aplicación debe comprobar la autoridad real y los bytes antes de escribirlo. */
export const saleRecoveryAttestations = pgTable("sale_recovery_attestations", {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    legacySaleId: uuid("legacy_sale_id").notNull().references(() => salesEntries.id),
    evidenceId: uuid("evidence_id").notNull().references(() => recoveryEvidence.id),
    idempotencyKey: uuid("idempotency_key").notNull(),
    purpose: text("purpose", { enum: ["SALE", "RECIPE_VERSION", "NO_PRIOR_CONSUMPTION"] }).notNull(),
    storageKey: text("storage_key").notNull(),
    evidenceUpdatedAt: timestamp("evidence_updated_at").notNull(),
    contentSha256: text("content_sha256").notNull(),
    byteLength: integer("byte_length").notNull(),
    sourceReference: text("source_reference").notNull(),
    reason: text("reason").notNull(),
    verifiedBy: text("verified_by").notNull().references(() => users.id),
    verifiedRole: text("verified_role", { enum: ["ADMIN", "OWNER", "SUPER_ADMIN"] }).notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }).default(sql`clock_timestamp()`).notNull(),
}, (table) => {
    const scope = sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
        AND (nullif(current_setting('app.current_branch_id', true), '') IS NULL
            OR ${table.branchId} = nullif(current_setting('app.current_branch_id', true), '')::uuid)`;
    return [
        unique("sale_recovery_attestation_idempotency_unique").on(table.companyId, table.idempotencyKey),
        index("sale_recovery_attestation_subject_idx").on(table.companyId, table.branchId, table.legacySaleId),
        check("sale_recovery_attestation_purpose_check", sql`${table.purpose} IN ('SALE','RECIPE_VERSION','NO_PRIOR_CONSUMPTION')`),
        check("sale_recovery_attestation_actor_check", sql`${table.verifiedRole} IN ('ADMIN','OWNER','SUPER_ADMIN')
            AND ${table.verifiedBy} = btrim(${table.verifiedBy}) AND length(${table.verifiedBy}) BETWEEN 1 AND 256`),
        check("sale_recovery_attestation_content_check", sql`${table.contentSha256} ~ '^[a-f0-9]{64}$' AND ${table.byteLength} BETWEEN 1 AND 20971520`),
        check("sale_recovery_attestation_source_check", sql`${table.sourceReference} = btrim(${table.sourceReference}) AND length(${table.sourceReference}) BETWEEN 1 AND 2000
            AND ${table.reason} = btrim(${table.reason}) AND length(${table.reason}) BETWEEN 1 AND 2000`),
        check("sale_recovery_attestation_key_check", sql`${table.storageKey} = 'companies/' || ${table.companyId}::text
            || '/branches/' || ${table.branchId}::text || '/sales-recovery/' || ${table.legacySaleId}::text || '/' || ${table.evidenceId}::text`),
        check("sale_recovery_attestation_time_check", sql`isfinite(${table.verifiedAt}) AND isfinite(${table.evidenceUpdatedAt})`),
        pgPolicy("sale_recovery_attestation_tenant", { for: "all", to: "public", using: scope,
            withCheck: sql`${scope} AND ${table.verifiedBy} = nullif(current_setting('app.current_actor_id', true), '')
                AND EXISTS (SELECT 1 FROM public.evidence e
                  JOIN public.sales_entries s ON s.id = ${table.legacySaleId} AND s.id::text = e.entity_id
                  JOIN public.branches b ON b.id = s.branch_id AND b.company_id = s.company_id
                  WHERE e.id = ${table.evidenceId} AND e.entity_type = 'SALE_RECOVERY' AND e.deleted_at IS NULL
                    AND e.company_id = ${table.companyId} AND e.branch_id = ${table.branchId}
                    AND s.company_id = ${table.companyId} AND s.branch_id = ${table.branchId}
                    AND e.storage_key = ${table.storageKey} AND e.updated_at = ${table.evidenceUpdatedAt}
                    AND ${table.verifiedAt} >= e.created_at AT TIME ZONE 'UTC'
                    AND ${table.verifiedAt} >= e.updated_at AT TIME ZONE 'UTC')` }),
    ];
}).enableRLS();

// M13: Daily sales cuts (corte de ventas diario por sucursal/turno/canal)
// Ingested from POS files (upload/WhatsApp) or a manual fallback form.
// All money amounts in cents (integer), consistent with invoices/sales_entries.
export const dailySalesCuts = pgTable("daily_sales_cuts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),

    businessDate: date("business_date").notNull(),
    shift: salesCutShiftEnum("shift").notNull(),
    channel: salesChannelEnum("channel").notNull().default('TOTAL'),

    // Money (cents)
    totalSales: integer("total_sales").notNull(),
    cashSales: integer("cash_sales"),
    cardSales: integer("card_sales"),
    otherPayments: integer("other_payments"), // vales, transferencias, agregadores
    // Fase 2 (capa dinero): arqueo físico de caja y depósito del turno.
    // varianceCents NO es columna: se deriva cashSales - cashCountedCents.
    cashCountedCents: integer("cash_counted_cents"), // efectivo contado físicamente
    depositedCents: integer("deposited_cents"), // depósito bancario del turno
    // Fase 3 (capa dinero): desglose de ventas por agregador (rappi/uber/didi/…)
    // en JSONB aditivo; otherPayments se mantiene como suma para compatibilidad.
    aggregatorSales: jsonb("aggregator_sales"),
    // Fase 4 (comisiones y TPV): la comisión efectivamente cobrada por la
    // terminal y el depósito que llegó al banco. Ambas NULLABLE a propósito:
    // `null` significa "no conciliado", que es distinto de un cero capturado.
    // `tpvVariance` sólo se calcula cuando existe el depósito — sin él no hay
    // comparación que hacer, y pintar $0.00 afirmaría que la terminal no depositó.
    commissionCents: integer("commission_cents"),
    tpvDepositCents: integer("tpv_deposit_cents"),

    /**
     * IVA trasladado del corte, en centavos (A3.1).
     *
     * `sales-ingestion-service` ya reconocía la columna de impuesto del POS y la
     * acumulaba en `agg.taxAmount`; el `INSERT` simplemente no la guardaba. Sin
     * ella, `totalSales` es venta CON IVA y todos los porcentajes del módulo
     * —food cost, labor cost, margen— se calculaban contra una base inflada un
     * 16%: un food cost real del 34.8% se veía como 30%, justo del lado verde
     * del semáforo.
     *
     * NULLABLE a propósito: `null` significa "el POS no lo exportó", que no es
     * lo mismo que un cero capturado. La distinción es la que decide si el
     * porcentaje se calcula sobre neto medido o sobre una base declarada.
     */
    taxAmount: integer("tax_amount"),

    avgTicket: integer("avg_ticket"),

    ticketCount: integer("ticket_count"),

    source: salesCutSourceEnum("source").notNull(),
    rawFileUrl: text("raw_file_url"),
    status: salesCutStatusEnum("status").notNull().default('PENDING_REVIEW'),
    validationNotes: text("validation_notes"),

    receivedBy: text("received_by").references(() => users.id),
    receivedAt: timestamp("received_at").defaultNow().notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    // One cut per branch/date/shift/channel — duplicates rejected at ingest (T25)
    dailySalesCutUnique: uniqueIndex("daily_sales_cut_unique").on(
        table.companyId,
        table.branchId,
        table.businessDate,
        table.shift,
        table.channel
    ),
    dailySalesCutsDateIdx: index("daily_sales_cuts_date_idx").on(
        table.companyId,
        table.branchId,
        table.businessDate
    ),
}));

/** FC-11: immutable, explicitly documented recognition/refund of a canonical cut. */
export const accountingSalesDocuments = pgTable("accounting_sales_documents", {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    cutId: uuid("cut_id").notNull().references(() => dailySalesCuts.id),
    kind: text("kind", { enum: ["SALE", "REFUND"] }).notNull(),
    version: integer("version").default(1).notNull(),
    originalId: uuid("original_id"),
    businessDate: date("business_date").notNull(),
    shift: text("shift").notNull(),
    channel: text("channel").notNull(),
    totalCents: integer("total_cents").notNull(),
    cashCents: integer("cash_cents").notNull(),
    cardCents: integer("card_cents").notNull(),
    platformCents: integer("platform_cents").notNull(),
    otherCents: integer("other_cents").notNull(),
    revenueCents: integer("revenue_cents").notNull(),
    revenueZeroRateCents: integer("revenue_zero_rate_cents").default(0).notNull(),
    revenueExemptCents: integer("revenue_exempt_cents").default(0).notNull(),
    discountCents: integer("discount_cents").notNull(),
    taxCents: integer("tax_cents").notNull(),
    iepsCents: integer("ieps_cents").default(0).notNull(),
    tipsCents: integer("tips_cents").notNull(),
    documentReference: text("document_reference").notNull(),
    reason: text("reason").notNull(),
    createdBy: text("created_by").notNull().references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
    unique("accounting_sales_company_id_unique").on(table.companyId, table.id),
    uniqueIndex("accounting_sales_cut_version_unique").on(table.companyId, table.cutId, table.version).where(sql`${table.kind} = 'SALE'`),
    uniqueIndex("accounting_sales_replacement_unique").on(table.companyId, table.originalId).where(sql`${table.kind} = 'SALE'`),
    index("accounting_sales_scope_idx").on(table.companyId, table.branchId, table.businessDate),
    index("accounting_sales_original_idx").on(table.companyId, table.originalId),
    foreignKey({ name: "accounting_sales_original_fk", columns: [table.companyId, table.originalId],
        foreignColumns: [table.companyId, table.id] }),
    check("accounting_sales_kind_check", sql`(${table.kind} = 'SALE' AND ${table.version} >= 1
      AND ((${table.version} = 1) = (${table.originalId} IS NULL)))
      OR (${table.kind} = 'REFUND' AND ${table.version} = 1 AND ${table.originalId} IS NOT NULL)`),
    check("accounting_sales_scope_check", sql`${table.shift} IN ('MATUTINO','VESPERTINO','COMPLETO')
      AND ${table.channel} IN ('TOTAL','SALON','DELIVERY','EVENTOS')`),
    check("accounting_sales_amounts_check", sql`${table.totalCents} > 0 AND ${table.cashCents} >= 0 AND ${table.cardCents} >= 0
      AND ${table.platformCents} >= 0 AND ${table.otherCents} >= 0 AND ${table.revenueCents} >= 0
      AND ${table.revenueZeroRateCents} >= 0 AND ${table.revenueExemptCents} >= 0
      AND (${table.revenueCents}::bigint + ${table.revenueZeroRateCents} + ${table.revenueExemptCents}) >= ${table.discountCents}
      AND ${table.discountCents} >= 0 AND ${table.taxCents} >= 0 AND ${table.iepsCents} >= 0 AND ${table.tipsCents} >= 0
      AND ${table.totalCents}::bigint = ${table.cashCents}::bigint + ${table.cardCents} + ${table.platformCents} + ${table.otherCents}
      AND ${table.totalCents}::bigint = ${table.revenueCents}::bigint + ${table.revenueZeroRateCents} + ${table.revenueExemptCents} - ${table.discountCents} + ${table.taxCents} + ${table.iepsCents} + ${table.tipsCents}`),
    check("accounting_sales_reference_check", sql`length(btrim(${table.documentReference})) BETWEEN 1 AND 200
      AND length(btrim(${table.reason})) BETWEEN 5 AND 500`),
    pgPolicy("accounting_sales_tenant", { for: "all", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
        withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
]).enableRLS();

/**
 * Cierres de lote físico de terminales TPV por turno (Módulo 6.2 - Conciliación TPV Banda 2).
 *
 * Registra por cada terminal autorizada de la sucursal: folio de lote, monto total cobrado
 * en tarjeta según voucher, propinas acumuladas y foto del voucher físico.
 * Base para comparar contra dailySalesCuts.cardSales y reportes de pasarelas.
 */
export const tpvShiftBatches = pgTable("tpv_shift_batches", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    salesCutId: uuid("sales_cut_id").notNull().references(() => dailySalesCuts.id, { onDelete: "cascade" }),
    terminalId: uuid("terminal_id").notNull().references(() => branchTerminals.id),

    /** Folio del lote físico (impreso en el ticket de cierre de lote). */
    batchNumber: text("batch_number").notNull(),

    /** Monto total cobrado en tarjeta según el voucher físico, en centavos. */
    cardAmountCents: integer("card_amount_cents").notNull(),

    /** Propinas acumuladas en tarjeta del lote, en centavos. */
    tipAmountCents: integer("tip_amount_cents").default(0).notNull(),

    /** Identificador de la foto del voucher físico en R2 o storage local. */
    voucherPhotoUrl: text("voucher_photo_url"),

    notes: text("notes"),

    capturedBy: text("captured_by").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    tpvShiftBatchesCutTerminalUnique: uniqueIndex("tpv_shift_batches_cut_terminal_unique").on(
        table.salesCutId,
        table.terminalId
    ),
    tpvShiftBatchesCompanyBranchIdx: index("tpv_shift_batches_company_branch_idx").on(
        table.companyId,
        table.branchId
    ),
    tpvShiftBatchesSalesCutIdx: index("tpv_shift_batches_sales_cut_idx").on(
        table.salesCutId
    ),
}));

export type TpvShiftBatch = typeof tpvShiftBatches.$inferSelect;
export type NewTpvShiftBatch = typeof tpvShiftBatches.$inferInsert;

// M13: POS column-mapping templates — per-tenant configurable mapping of
// POS export columns → canonical sales-cut fields (plan decision 4).
// The mapping JSONB also stores fileShape, headerRow, and date/decimal
// format metadata so T27 can reuse a template without re-detection.
export const posMappingTemplates = pgTable("pos_mapping_templates", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    name: text("name").notNull(),
    posSystem: text("pos_system"), // free text: Soft Restaurant, Aloha, Square, genérico…

    mapping: jsonb("mapping").notNull(), // { canonicalField: sourceColumn, ...metadata }
    paymentMethodMapping: jsonb("payment_method_mapping"), // { paymentLabel: CASH|CARD|DELIVERY|OTHER }

    isDefault: boolean("is_default").default(false).notNull(),
    createdBy: text("created_by").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    posMappingTemplatesCompanyIdx: index("pos_mapping_templates_company_idx").on(
        table.companyId
    ),
}));

/**
 * Estatus de pago de un CFDI recibido.
 *
 * Sin `PARTIAL` a propósito: un pago parcial necesita un libro de pagos con su
 * propio complemento CFDI, y eso es un módulo, no una columna. Mientras tanto
 * es mejor no ofrecer un estado que el sistema no puede sostener.
 */
export const invoicePaymentStatusEnum = pgEnum("invoice_payment_status", ['PENDING', 'PAID', 'CANCELLED']);

export type InvoiceDestination = "UNCLASSIFIED" | "INVENTORY_PURCHASE" | "OPERATING_EXPENSE" | "SERVICE_ORDER";
export type InvoiceClassificationSource = "CAPTURE" | "MANUAL" | "BACKFILL";

export const invoices = pgTable("invoices", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    supplierId: uuid("supplier_id").references(() => suppliers.id),
    /** Identidad directa para servicios; supplierId conserva compatibilidad con compras. */
    payeeId: uuid("payee_id"),
    /** Los históricos conservan su elegibilidad previa hasta la revisión de T12. */
    destination: text("destination").$type<InvoiceDestination>().default("UNCLASSIFIED").notNull(),
    classifiedAt: timestamp("classified_at", { withTimezone: true }),
    classifiedBy: text("classified_by").references(() => users.id),
    classificationReason: text("classification_reason"),
    classificationSource: text("classification_source").$type<InvoiceClassificationSource>(),
    purchaseOrderId: uuid("purchase_order_id").references(() => purchaseOrders.id),
    receivingReportId: uuid("receiving_report_id").references(() => receivingReports.id),

    /**
     * Contrato recurrente al que pertenece este CFDI (V1.1).
     *
     * `supplier_id` no basta como llave: un proveedor puede tener varios
     * contratos —un arrendador que además cobra mantenimiento, CFE con dos
     * medidores— y comparar la factura contra todos ellos hacía que cada
     * recibo disparara sobrecosto contra el de base menor.
     *
     * Nullable porque las facturas ya capturadas no tienen con qué llenarlo.
     * Cuando falta, la detección infiere por (proveedor, sucursal) y sólo
     * compara si el candidato es único; ante ambigüedad no compara nada.
     */
    recurringContractId: uuid("recurring_contract_id").references(() => recurringContracts.id, { onDelete: "set null" }),

    /**
     * Orden de servicio que este CFDI liquida (control OC/OS).
     *
     * Simétrico a `purchaseOrderId`: una OC ya podía ligarse a su factura, pero
     * una OS cerrada (`service_orders.status = CLOSED`, con su `amount`) no
     * tenía ninguna columna donde anclar el CFDI real del proveedor cuando
     * llegaba. Nullable porque el auto-match sólo liga cuando el candidato es
     * único (mismo criterio que `recurringContractId`); ante ambigüedad, o
     * cuando la OS se hizo con `serviceProviderId` en vez de `supplierId`, se
     * captura a mano desde el detalle de la OS.
     */
    serviceOrderId: uuid("service_order_id").references(() => serviceOrders.id, { onDelete: "set null" }),

    uuid: text("uuid").unique().notNull(),
    folio: text("folio"),
    serie: text("serie"),
    fecha: text("fecha").notNull(),
    subtotal: integer("subtotal").notNull(),
    taxAmount: integer("tax_amount").default(0).notNull(),
    iepsCents: integer("ieps_cents").default(0).notNull(),
    isrWithheldCents: integer("isr_withheld_cents").default(0).notNull(),
    ivaWithheldCents: integer("iva_withheld_cents").default(0).notNull(),
    total: integer("total").notNull(),
    currency: text("currency").default("MXN").notNull(),
    rfcEmisor: text("rfc_emisor").notNull(),
    nombreEmisor: text("nombre_emisor"),
    rfcReceptor: text("rfc_receptor").notNull(),
    nombreReceptor: text("nombre_receptor"),
    
    matchStatus: text("match_status").default("PENDING").notNull(),

    /**
     * Último estado que el SAT reportó para este CFDI (A6.3 / F15).
     *
     * `VIGENTE` | `CANCELADO` | `NO_ENCONTRADO` | `ERROR`, o `null` mientras
     * nadie lo haya consultado. Existe porque un CFDI se conciliaba **una vez**
     * —`SIN_MATCH` o `CONCILIADA`— y no se volvía a mirar nunca: si el proveedor
     * cancelaba una factura que el grupo ya había deducido, nada lo detectaba.
     * La cancelación es unilateral del emisor y no avisa; el receptor se entera
     * cuando el SAT le rechaza la deducción, meses después.
     */
    satStatus: text("sat_status"),

    /** Cuándo se consultó por última vez. `null` = nunca revalidado. */
    satCheckedAt: timestamp("sat_checked_at"),

    hasPriceDiscrepancy: boolean("has_price_discrepancy").default(false).notNull(),
    hasQtyDiscrepancy: boolean("has_qty_discrepancy").default(false).notNull(),

    // Autorización de excepción para 3-Way Match con discrepancia (Módulo 5.2)
    exceptionApprovedBy: text("exception_approved_by").references(() => users.id),
    exceptionApprovedAt: timestamp("exception_approved_at"),
    exceptionReason: text("exception_reason"),

    // --- Cuentas por pagar (M15 §"Cuentas por pagar como consecuencia") -----
    // `match_status` describe la conciliación contra la OC y la recepción; NO
    // dice si ya se pagó. Sin estas tres columnas una factura liquidada seguía
    // proyectándose como salida futura en el flujo de efectivo para siempre.
    /** Fecha límite de pago = fecha del CFDI + días de crédito del proveedor. */
    dueDate: date("due_date"),
    paymentStatus: invoicePaymentStatusEnum("payment_status").default('PENDING').notNull(),
    paidAt: timestamp("paid_at"),
    /** Quién registró el pago. Texto libre por consistencia con `users.id`. */
    paidBy: text("paid_by").references(() => users.id),
    paymentNotes: text("payment_notes"),

    xmlContent: text("xml_content"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    invoicesServiceOrderIdx: index("invoices_service_order_idx").on(table.serviceOrderId),
    invoicesPayeeDestinationIdx: index("invoices_payee_destination_idx").on(table.companyId, table.payeeId, table.destination),
    invoicesUuidCasefoldUnique: uniqueIndex("invoices_uuid_casefold_unique").on(sql`upper(${table.uuid})`),
    invoicesPayeeCompanyFk: foreignKey({ name: "invoices_payee_company_fk", columns: [table.companyId, table.payeeId],
        foreignColumns: [payees.companyId, payees.id] }),
    destinationCheck: check("invoices_destination_check", sql`${table.destination} IN ('UNCLASSIFIED','INVENTORY_PURCHASE','OPERATING_EXPENSE','SERVICE_ORDER')`),
    classificationCheck: check("invoices_classification_check", sql`
        (${table.destination} = 'UNCLASSIFIED' AND ${table.classifiedAt} IS NULL AND ${table.classifiedBy} IS NULL
            AND ${table.classificationReason} IS NULL AND ${table.classificationSource} IS NULL)
        OR (${table.classifiedAt} IS NOT NULL AND ${table.classifiedBy} IS NOT NULL
            AND ${table.classificationReason} IS NOT NULL AND length(btrim(${table.classificationReason})) BETWEEN 5 AND 500
            AND ${table.classificationSource} IS NOT NULL AND ${table.classificationSource} IN ('CAPTURE','MANUAL','BACKFILL'))`),
    operatingDestinationCheck: check("invoices_operating_destination_check", sql`${table.destination} <> 'OPERATING_EXPENSE'
        OR (${table.payeeId} IS NOT NULL AND ${table.branchId} IS NOT NULL AND ${table.currency} = 'MXN'
            AND ${table.purchaseOrderId} IS NULL AND ${table.receivingReportId} IS NULL AND ${table.serviceOrderId} IS NULL)`),
    serviceOrderDestinationCheck: check("invoices_service_order_destination_check", sql`${table.destination} <> 'SERVICE_ORDER'
        OR (${table.serviceOrderId} IS NOT NULL AND ${table.payeeId} IS NOT NULL AND ${table.branchId} IS NOT NULL
            AND ${table.currency} = 'MXN' AND ${table.purchaseOrderId} IS NULL AND ${table.receivingReportId} IS NULL)`),
}));

export const invoiceLines = pgTable("invoice_lines", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    invoiceId: uuid("invoice_id").notNull().references(() => invoices.id, { onDelete: 'cascade' }),
    itemId: uuid("item_id").references(() => inventoryItems.id),
    
    claveProdServ: text("clave_prod_serv").notNull(),
    noIdentificacion: text("no_identificacion"),
    cantidad: numeric("cantidad", { precision: 10, scale: 4 }).notNull(),
    claveUnidad: text("clave_unidad").notNull(),
    unidad: text("unidad"),
    descripcion: text("descripcion").notNull(),
    valorUnitario: integer("valor_unitario").notNull(),
    importe: integer("importe").notNull(),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const creditNotes = pgTable("credit_notes", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    invoiceId: uuid("invoice_id").references(() => invoices.id, { onDelete: 'set null' }),
    
    uuid: text("uuid").unique().notNull(),
    folio: text("folio"),
    serie: text("serie"),
    fecha: text("fecha").notNull(),
    subtotal: integer("subtotal").notNull(),
    taxAmount: integer("tax_amount").default(0).notNull(),
    iepsCents: integer("ieps_cents").default(0).notNull(),
    isrWithheldCents: integer("isr_withheld_cents").default(0).notNull(),
    ivaWithheldCents: integer("iva_withheld_cents").default(0).notNull(),
    total: integer("total").notNull(),
    currency: text("currency").default("MXN").notNull(),
    reason: text("reason"),
    xmlContent: text("xml_content"),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const supplierClaimStatusEnum = pgEnum("supplier_claim_status", ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']);
export const supplierClaimTypeEnum = pgEnum("supplier_claim_type", ['SHORTAGE', 'DAMAGE', 'PRICE_DIFFERENCE', 'QUALITY']);

export const supplierClaims = pgTable("supplier_claims", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    claimNumber: text("claim_number").notNull().unique(),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    
    status: supplierClaimStatusEnum("status").default('OPEN').notNull(),
    type: supplierClaimTypeEnum("type").notNull(),
    
    description: text("description"),
    totalAmount: integer("total_amount"), // Claim amount in cents
    resolution: text("resolution"),
    resolvedBy: text("resolved_by"),
    resolvedAt: timestamp("resolved_at"),
    notes: text("notes"),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const forecastResults = pgTable("forecast_results", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull(),
    branchId: uuid("branch_id"),
    recipeId: uuid("recipe_id").notNull(),
    forecastDate: timestamp("forecast_date").notNull(),
    predictedQuantity: integer("predicted_quantity").notNull(),
    confidenceScore: integer("confidence_score").default(0),
    actualQuantity: integer("actual_quantity"),
    metadata: jsonb("metadata").default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const inventoryPeriodStatusEnum = pgEnum("inventory_period_status", ['OPEN', 'LOCKED', 'CLOSED']);

export const inventoryPeriods = pgTable("inventory_periods", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    
    periodStart: timestamp("period_start").notNull(),
    periodEnd: timestamp("period_end").notNull(),
    status: inventoryPeriodStatusEnum("status").default('OPEN').notNull(),
    
    closedBy: text("closed_by"),
    closedAt: timestamp("closed_at"),
    notes: text("notes"),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const supplierItems = pgTable("supplier_items", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
    itemId: uuid("item_id").notNull().references(() => inventoryItems.id),
    supplierSku: text("supplier_sku"),
    price: integer("price"),
    presentation: text("presentation"),
    leadTimeDays: integer("lead_time_days").default(3),
    /**
     * Proveedor principal vs alterno del insumo (manual loteprod §4: "si el
     * principal falla, el alterno ya está aprobado"). 1 = principal, 2+ =
     * alternos en orden de preferencia, null = en el catálogo pero sin
     * clasificar.
     *
     * `inventory_items.supplier_id` —lo que agrupa las OC del sugeridor— queda
     * como ESPEJO del rango 1: la fuente de verdad es esta columna y el
     * servicio los mueve juntos, para no terminar con dos respuestas distintas
     * a "¿a quién le compro esto?".
     */
    preferenceRank: integer("preference_rank"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    supplierItemUnique: uniqueIndex("supplier_item_unique").on(table.supplierId, table.itemId),
    // Un insumo tiene A LO MÁS un proveedor principal. La regla vive en la BD
    // porque "quién surte esto" no puede depender de que el servicio se acuerde
    // de degradar al anterior.
    supplierItemPrimaryUnique: uniqueIndex("supplier_item_primary_unique")
        .on(table.companyId, table.itemId)
        .where(sql`${table.preferenceRank} = 1`),
}));

export const nom035ActionPlans = pgTable("nom035_action_plans", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    title: text("title").notNull(),
    description: text("description"),
    riskCategory: text("risk_category").default('GENERAL').notNull(), // PSICOSOCIAL, VIOLENCIA, JORNADA, etc.
    priority: text("priority").default('MEDIUM').notNull(), // LOW, MEDIUM, HIGH, URGENT
    status: text("status").default('PENDING').notNull(), // PENDING, IN_PROGRESS, RESOLVED, CANCELLED
    assignedTo: text("assigned_to").references(() => users.id),
    dueDate: timestamp("due_date"),
    remediationMeasures: jsonb("remediation_measures").default(sql`'[]'::jsonb`).notNull(), // Array of actions/measures
    evidenceUrl: text("evidence_url"), // Supporting evidence document or photo
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Fase 11 (T41): Tenant operating model — 7 structural dimensions (design §2)
// that condition authorization flows, data visibility and consolidation.
// One row per company; created with Case-A defaults on company creation.
// ---------------------------------------------------------------------------

export const purchasingStructureEnum = pgEnum("purchasing_structure", ['CENTRALIZADA', 'POR_SUCURSAL', 'HIBRIDO']);
export const foodProductionEnum = pgEnum("food_production", ['IN_SITU', 'COCINA_CENTRAL', 'MIXTO']);
export const treasuryModelEnum = pgEnum("treasury_model", ['CUENTA_UNICA', 'CUENTA_POR_SUCURSAL', 'MIXTO']);
export const supplierPaymentModelEnum = pgEnum("supplier_payment_model", ['CENTRALIZADO', 'POR_SUCURSAL', 'HIBRIDO']);
export const managerAutonomyEnum = pgEnum("manager_autonomy", ['ALTA', 'MEDIA', 'BAJA']);
export const payrollDispersionEnum = pgEnum("payroll_dispersion", ['CONSOLIDADA', 'POR_RAZON_SOCIAL', 'MIXTO']);
export const tenantTypeEnum = pgEnum("tenant_type", ['GRUPO_PROPIO', 'MIXTO_FRANQUICIAS']);

export const tenantOperatingConfig = pgTable("tenant_operating_config", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    // The 7 operating-model dimensions (defaults = Case A: centralized group, medium autonomy)
    purchasingStructure: purchasingStructureEnum("purchasing_structure").notNull().default('CENTRALIZADA'),
    foodProduction: foodProductionEnum("food_production").notNull().default('IN_SITU'),
    treasuryModel: treasuryModelEnum("treasury_model").notNull().default('CUENTA_UNICA'),
    supplierPayment: supplierPaymentModelEnum("supplier_payment").notNull().default('CENTRALIZADO'),
    managerAutonomy: managerAutonomyEnum("manager_autonomy").notNull().default('MEDIA'),
    payrollDispersion: payrollDispersionEnum("payroll_dispersion").notNull().default('CONSOLIDADA'),
    tenantType: tenantTypeEnum("tenant_type").notNull().default('GRUPO_PROPIO'),

    // Authorization thresholds in cents (null = no cap).
    // Defaults mirror the M16 policy (T38): manager < $1,000 MXN, double approval >= $10,000 MXN,
    // petty cash fund $5,000 MXN per branch. Admins can clear any of them to mean "sin tope".
    managerAuthLimitCents: integer("manager_auth_limit_cents").default(100000),
    doubleApprovalThresholdCents: integer("double_approval_threshold_cents").default(1000000),
    pettyCashLimitCents: integer("petty_cash_limit_cents").default(500000),

    // Tope mensual por sucursal para compras/OS de tipo EMERGENCIA (finzasordenes.md §4).
    // NULL = sin tope (default conservador hasta que el admin lo configure);
    // budget-service lo valida al enviar a aprobación.
    emergencyPurchaseCapCents: integer("emergency_purchase_cap_cents"),

    // Objetivos financieros del grupo (M13/M16). Vivían hardcodeados en
    // `components/sales/financial-kpi-cards.tsx` y en `financial-kpi-service`,
    // así que una marisquería y una taquería compartían el mismo food cost
    // objetivo. El diseño §2 es explícito: esto es configuración, no código.
    //
    // Food y labor: MENOR es mejor (target = tope sano, warn = tope tolerable).
    // Margen: MAYOR es mejor (target = piso sano, warn = piso tolerable).
    foodCostTargetPercent: numeric("food_cost_target_percent", { precision: 5, scale: 2 }).default("30.00"),
    foodCostWarnPercent: numeric("food_cost_warn_percent", { precision: 5, scale: 2 }).default("35.00"),
    laborCostTargetPercent: numeric("labor_cost_target_percent", { precision: 5, scale: 2 }).default("28.00"),
    laborCostWarnPercent: numeric("labor_cost_warn_percent", { precision: 5, scale: 2 }).default("32.00"),
    healthyMarginTargetPercent: numeric("healthy_margin_target_percent", { precision: 5, scale: 2 }).default("45.00"),
    healthyMarginWarnPercent: numeric("healthy_margin_warn_percent", { precision: 5, scale: 2 }).default("35.00"),

    // T11 (conteo/producción/merma): % de varianza entre lo contado y lo
    // calculado que, cuando el faltante lo supera, genera merma automática
    // con razón OTHER y origen `diferencia_conteo`. Default 5%.
    mermaVarianceThresholdPct: numeric("merma_variance_threshold_pct", { precision: 5, scale: 2 }).default("5.00"),

    // Task 10 plan-aguinaldo: práctica de nómina. `text` a propósito (no enum
    // pg) porque son dimensiones nuevas con reglas de transición aún abiertas.
    // `payrollPracticeMode`: FORMAL (default cuando NULL) | MIXED — en MIXED es
    // legítimo capturar `employeeContracts.effectiveSalaryCents`. La parte en
    // efectivo SIEMPRE se ve como gap: nunca se mezcla con el timbrado (riesgo
    // de sub-registro, R: "la config podría normalizar la práctica informal").
    // `aguinaldoBase`: qué base paga el aguinaldo: REGISTERED (default) | EFFECTIVE.
    // La lectura resuelve NULL → REGISTERED/FORMAL; el consumidor nunca ve undefined.
    payrollPracticeMode: text("payroll_practice_mode"),
    aguinaldoBase: text("aguinaldo_base"),

    // Task 9 plan-aguinaldo: visibilidad de la provisión mensual informativa
    // de aguinaldo en costo laboral (DERIVED/estimación, NO es asiento contable
    // ni pasivo formal). Default visible; cada inquilino la puede ocultar.
    showAguinaldoProvision: boolean("show_aguinaldo_provision").notNull().default(true),

    /**
     * Tasa de IVA con la que se estima la venta neta cuando el POS no exporta
     * el impuesto (A3.2, decisión D1).
     *
     * Default 16 porque es la tasa general y toda la venta de un QSR es alimento
     * preparado. **No es un cálculo, es un supuesto**, y el renglón que la usa se
     * declara `DERIVED` y lo dice en su nota: no todos los inquilinos venden al
     * 16% —un abarrote mezcla tasas y una sucursal en franja fronteriza tiene la
     * suya—, así que se configura y se puede apagar.
     *
     * `null` = no estimar. El porcentaje se calcula sobre la base bruta y el
     * renglón lo declara. Es la conducta honesta para quien no quiere que Pulso
     * suponga una tasa por él.
     */
    vatRatePercent: numeric("vat_rate_percent", { precision: 5, scale: 2 }).default("16.00"),

    /**
     * Carga patronal como % sobre el salario bruto (A3.3, decisión D2).
     *
     * `labor-cost-service` mide nómina **bruta**: salarios y horas. El objetivo
     * contra el que se compara (`laborCostTargetPercent`, default 28.00) es un
     * número de industria que viene *cargado* — incluye IMSS, INFONAVIT,
     * provisiones y el impuesto estatal sobre nómina. El semáforo pintaba verde
     * un 22% bruto que cargado ronda el 29%, y nómina es el renglón que un QSR
     * ajusta cada semana con la programación de turnos.
     *
     * `null` a propósito: con `null` el KPI se rotula "bruto" y el semáforo no
     * pinta color, porque comparar bruto contra un objetivo cargado no dice
     * nada. Con valor, se aplica y el renglón se declara `DERIVED`.
     *
     * **No es un cálculo de IMSS.** Calcular SBC, topes UMA y ramas de seguro es
     * un módulo entero; esto es un factor que pone la cifra en el mismo orden de
     * magnitud que el objetivo contra el que se compara, y lo dice.
     */
    laborBurdenFactorPercent: numeric("labor_burden_factor_percent", { precision: 5, scale: 2 }),

    /**
     * Impuesto Sobre Nóminas estatal, en % (A3.3).
     *
     * Línea propia dentro de la carga patronal y **no** constante de módulo: es
     * estatal. Nuevo León cobra 3%, la CDMX 4%, Jalisco 2% — un grupo con
     * sucursales en dos estados no tiene una sola tasa, y hardcodear la de
     * Monterrey le mentiría a todos los demás. `null` = no se conoce, no se suma.
     */
    payrollStateTaxPercent: numeric("payroll_state_tax_percent", { precision: 5, scale: 2 }),

    /**
     * LEG-01: Overrides laborales más restrictivos que la LFT (contrato colectivo
     * o política interna). Nunca pueden ser más laxos que la ley; el servidor
     * rechaza cualquier valor que relaje un tope legal (Art. 52 LFT).
     */
    laborOverrides: jsonb("labor_overrides").$type<{
        maxWeeklyHours?: number;
        maxDoubleOvertimeHours?: number;
        maxTripleOvertimeHours?: number;
        maxExtraHoursPerDay?: number;
        maxExtraDaysPerWeek?: number;
    } | null>(),

    /**
     * QSR-INV-03 (Task 4): Política ante stock insuficiente al registrar ventas POS.
     * - `BLOCK` (default): rechaza la revisión si falta stock físico en algún insumo.
     * - `DEFER_RECONCILE`: consume lo disponible por FEFO y registra el faltante en
     *   `inventory_consumption_shortfalls` para conciliarlo al recibir mercancía.
     */
    saleShortfallPolicy: text("sale_shortfall_policy").default("BLOCK"),

    /**
     * QSR-INV-08 (Task 14a): Cadencia de entrega de cortes/mix POS para
     * workflows y recordatorios (`DAILY` | `WEEKLY` | `BIWEEKLY` | `MONTHLY`).
     */
    expirationAlertDays: integer("expiration_alert_days").notNull().default(7),
    salesMixCadence: text("sales_mix_cadence").default("DAILY"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    expirationAlertDaysCheck: check("tenant_operating_config_expiration_alert_days_check", sql`${table.expirationAlertDays} BETWEEN 1 AND 30`),
    tenantOperatingConfigCompanyUnique: uniqueIndex("tenant_operating_config_company_unique").on(table.companyId),
}));

/**
 * C14.2 — historial de actor y cambio de la configuración del grupo.
 *
 * Una fila por campo modificado en un PUT: quién lo cambió, cuándo, y de qué
 * valor a qué valor. Antes, un cambio de IVA o de carga patronal quedaba
 * borrado: la fila conservaba sólo el valor final, y nadie podía explicar por
 * qué un mes cerraba 2 puntos más barato.
 *
 * Sin FK a `users`: el actor se referencia por id como en `data_access_logs`,
 * y un usuario eliminado no debe impedir consultar su propio rastro.
 */
export const configChangeLogs = pgTable("config_change_logs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    userId: text("user_id").notNull(),
    fieldName: text("field_name").notNull(),
    oldValue: jsonb("old_value"),
    newValue: jsonb("new_value"),
    // NULL preserves legacy history and other writers without inventing a reason.
    reason: text("reason"),
    performedAt: timestamp("performed_at").defaultNow().notNull(),
}, (table) => ({
    configChangeLogsCompanyTimeIdx: index("config_change_logs_company_time_idx").on(table.companyId, table.performedAt),
    // C14.3 — la vigencia se resuelve con "el último cambio de este campo
    // anterior a esta fecha"; este índice es el que la hace barata.
    configChangeLogsParamIdx: index("config_change_logs_param_idx").on(table.companyId, table.fieldName, table.performedAt),
    configChangeLogsReasonCheck: check("config_change_logs_reason_check", sql`${table.reason} IS NULL OR
        (char_length(${table.reason}) BETWEEN 4 AND 1000 AND ${table.reason} !~ '^[[:space:]]|[[:space:]]$')`),
    recipePolicyAuditReader: pgPolicy("recipe_policy_audit_reader", { for: "select", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND ${table.fieldName} LIKE 'recipe_consumption_policy:%'` }),
    recipePolicyAuditWriter: pgPolicy("recipe_policy_audit_writer", { for: "insert", to: "public",
        withCheck: sql`(${table.companyId} = nullif(current_setting('app.current_company_id', true), '')::uuid
            AND ${table.fieldName} ~ '^recipe_consumption_policy:[0-9a-f-]{36}$'
            AND jsonb_typeof(${table.newValue}) = 'object'
            AND length(btrim(${table.newValue}->>'auditReason')) BETWEEN 4 AND 1000) IS TRUE` }),
})).enableRLS();

// ---------------------------------------------------------------------------
// M16: Pagos y Gastos / Caja Chica (T34)
// ---------------------------------------------------------------------------

export const pettyCashTransactionTypeEnum = pgEnum("petty_cash_transaction_type", ['OUT', 'REPLENISHMENT', 'ADJUSTMENT']);
/**
 * Forma de pago de un gasto operativo (A4.1).
 *
 * Existe para la regla del artículo 27-III de la LISR: el efectivo deja de ser
 * deducible arriba de $2,000 MXN. Sin distinguir la forma de pago, Control
 * Interno no puede señalar el gasto que le cuesta impuestos al grupo.
 */
export const expensePaymentMethodEnum = pgEnum("expense_payment_method", [
  'EFECTIVO',
  'TRANSFERENCIA',
  'TARJETA',
  'DOMICILIADO',
  'CHEQUE',
]);

export const operatingExpenseCategoryEnum = pgEnum("operating_expense_category", [
  'RENTA',
  'SERVICIOS',
  'MANTENIMIENTO',
  'PUBLICIDAD',
  'SERVICIOS_PROFESIONALES',
  'OTROS'
]);
export const operatingExpenseStatusEnum = pgEnum("operating_expense_status", ['PENDING_APPROVAL', 'PENDING_OVERBUDGET_APPROVAL', 'APPROVED', 'REJECTED', 'PAID']);

export const pettyCashFunds = pgTable("petty_cash_funds", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),

    // Sin default a propósito (A1): los $5,000 que había aquí no eran una
    // convención, eran el monto que el sistema inventaba cuando `getOrCreateFund`
    // creaba el fondo al leerlo, y se presentaban como saldo real de la cadena.
    // `openFund` siempre pasa valores explícitos —el efectivo que de verdad se
    // entregó a la sucursal—, así que el default ya no lo usaba nadie; se quita
    // para que tampoco pueda volver a usarlo un INSERT futuro.
    fundAmount: integer("fund_amount").notNull(), // in cents
    currentBalance: integer("current_balance").notNull(), // in cents
    lowThreshold: integer("low_threshold").notNull(), // in cents
    active: boolean("active").notNull().default(true),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    pettyCashFundBranchUnique: uniqueIndex("petty_cash_fund_branch_unique").on(table.companyId, table.branchId),
}));

export const pettyCashTransactions = pgTable("petty_cash_transactions", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    fundId: uuid("fund_id").notNull().references(() => pettyCashFunds.id),

    type: pettyCashTransactionTypeEnum("type").notNull(),
    amount: integer("amount").notNull(), // in cents
    concept: text("concept").notNull(),
    category: operatingExpenseCategoryEnum("category"),

    /**
     * Partida presupuestal contra la que corre la salida (A4.2). NULLABLE por la
     * misma razón que en `operating_expenses`: el hielo y el taxi de hoy no
     * tienen centro de costo, y obligarlo haría que la gente eligiera cualquiera
     * con tal de guardar.
     *
     * La tabla ya guardaba `category` con el mismo enum que los gastos
     * operativos —la intención de contabilizarla estaba ahí desde el principio—
     * pero fuera de su propio servicio ningún archivo del repo la leía: la
     * utilidad operativa del P&L venía sobreestimada exactamente en el monto de
     * la caja chica, sin que ninguna pantalla lo advirtiera. En un QSR eso es el
     * hielo, el gas de emergencia, el plomero y el taxi del insumo que faltó; en
     * 15 sucursales deja de ser menudencia.
     */
    costCenterId: uuid("cost_center_id").references(() => costCenters.id),

    evidenceUrl: text("evidence_url"),
    /** FC-15 — identidad documental canónica compartida con operating_expenses (nunca una URL sola). */
    voucherReference: text("voucher_reference"),
    /** FC-15 — IVA acreditable documentado en centavos (null ≠ cero). */
    taxAmount: integer("tax_amount"),
    /** FC-15 — fecha explícita del movimiento o comprobante de caja chica. */
    businessDate: date("business_date"),
    /** FC-15 — partida PETTY_CASH_REIMBURSEMENT confirmada que respalda una reposición de fondo. */
    paymentRunItemId: uuid("payment_run_item_id").references(() => paymentRunItems.id),
    workflowInstanceId: text("workflow_instance_id"),

    registeredBy: text("registered_by").notNull().references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    authorizationNotes: text("authorization_notes"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Contrapartes (payees) — Fase 1 de `tasks/plan-payees-contrapartes.md`.
//
// El módulo de finanzas modeló "a quién le pagamos" con `suppliers`, pero esa
// entidad es 100% de inventario (3-way match, SKUs, reclamaciones de
// mercancía). La renta, la luz, el gas, el internet y el contador —los gastos
// operativos más grandes— no tienen dónde vivir su identidad: el "a quién"
// quedaba enterrado en la descripción del gasto y la CxP agrupaba por
// categoría en vez de por beneficiario real.
//
// `payees` es la contraparte universal del módulo de finanzas: a quién se le
// paga. No distingue tipo en esta fase (la especialización `kind='SUPPLIER'`
// llega en Fase 3, cuando `suppliers` pase a ser un payee con atributos de
// compra). El RFC es opcional a propósito: un plomero o una ferretería que no
// emiten CFDI son contrapartes legítimas de gasto.
// ---------------------------------------------------------------------------
export const payees = pgTable("payees", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    name: text("name").notNull(),
    /** RFC opcional: hay contrapartes de gasto que no emiten CFDI. */
    taxId: text("tax_id"),
    contactName: text("contact_name"),
    email: text("email"),
    phone: text("phone"),
    /** Baja lógica. Los gastos históricos conservan el nombre aunque se dé de baja. */
    active: boolean("active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    companyIdUnique: unique("payees_company_id_unique").on(table.companyId, table.id),
    /**
     * Antifragmentación: "CFE" y "Comisión Federal de Electricidad" son la
     * misma contraparte. Sin esto, la CxP que esta fase intenta arreglar
     * ("a quién le debo") se rompe sola con dos filas para el mismo pagador.
     */
    payeesCompanyNameUnique: uniqueIndex("payees_company_name_unique").on(
        table.companyId,
        sql`lower(${table.name})`
    ),
}));

// ---------------------------------------------------------------------------
// Buzón fiscal: CFDIs recibidos vía descarga masiva SAT (FiscalAPI)
// ---------------------------------------------------------------------------

/** Ciclo de conciliación de cada CFDI descargado del buzón. */
export const cfdiConciliationStatusEnum = pgEnum("cfdi_conciliation_status", [
    /** Descargado del buzón; la conciliación no encontró contraparte/monto. */
    'SIN_MATCH',
    /** Matcheado contra OC y/o gasto por taxId del emisor + monto ±$0.01. */
    'CONCILIADA',
]);

export const cfdiRecibidos = pgTable("cfdi_recibidos", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),

    /** Tenant dueño del buzón (el receptor del CFDI). Scope multi-tenant. */
    companyId: uuid("company_id").notNull().references(() => companies.id),

    /** Folio fiscal SAT — identidad del comprobante e idempotencia de la baja. */
    invoiceUuid: text("invoice_uuid").notNull().unique(),

    issuerTin: text("issuer_tin").notNull(),
    issuerName: text("issuer_name"),
    recipientTin: text("recipient_tin"),

    /** Total del comprobante CON impuestos, en centavos (convención del repo). */
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").default('MXN'),

    invoiceDate: timestamp("invoice_date", { withTimezone: true }),
    satCertificationDate: timestamp("sat_certification_date", { withTimezone: true }),

    /** Solicitud FiscalAPI que trajo este metadata (trazabilidad de la baja). */
    downloadRequestId: text("download_request_id"),

    /** Resultado de la conciliación contra OCs/gastos del tenant. */
    conciliationStatus: cfdiConciliationStatusEnum("conciliation_status").default('SIN_MATCH').notNull(),
    matchedSupplierId: uuid("matched_supplier_id").references(() => suppliers.id),
    matchedPayeeId: uuid("matched_payee_id").references(() => payees.id),
    matchedPurchaseOrderId: uuid("matched_purchase_order_id").references(() => purchaseOrders.id),
    matchedExpenseId: uuid("matched_expense_id").references(() => operatingExpenses.id),

    /** Metadata crudo de FiscalAPI, para diagnóstico sin re-bajar el buzón. */
    rawMetadata: jsonb("raw_metadata"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    // El dashboard filtra por empresa + fecha; la conciliación busca por emisor.
    companyIdDateIdx: index("cfdi_recibidos_company_date_idx").on(table.companyId, table.invoiceDate),
    companyIssuerIdx: index("cfdi_recibidos_company_issuer_idx").on(table.companyId, table.issuerTin),
}));

export const operatingExpenses = pgTable("operating_expenses", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    /**
     * A quién se le paga. NULLABLE a propósito: los gastos casuales (taxi,
     * hielo, plomero) no tienen contraparte recurrente y no deben forzar crear
     * un catálogo. Los que sí la tienen alimentan "a quién le debo" en CxP y,
     * en Fase 2, el flujo de CLABE/lote (`tasks/plan-payees-contrapartes.md`).
     */
    payeeId: uuid("payee_id").references(() => payees.id),

    /**
     * Partida presupuestal contra la que corre el gasto (F3.1). NULLABLE por la
     * misma razón que `payee_id`: el taxi, el hielo y el plomero de hoy no
     * tienen centro de costo, y obligarlo haría que la gente eligiera cualquiera
     * con tal de guardar. Un gasto sin centro de costo NO consume presupuesto y
     * se cuenta aparte, en el renglón "sin clasificar" del tablero.
     */
    costCenterId: uuid("cost_center_id").references(() => costCenters.id),

    category: operatingExpenseCategoryEnum("category").notNull(),
    /** Folio consecutivo auditable: `GO-[SUCURSAL]-[AÑO]-[0001]` emitido al registrar el gasto. */
    folio: text("folio"),
    amount: integer("amount").notNull(), // in cents
    description: text("description").notNull(),
    /** Foto del ticket/comprobante (gastos sin CFDI: hielo, ferretería, taxi, plomero). */
    evidenceUrl: text("evidence_url"),
    /** FC-15 — identidad documental canónica compartida con petty_cash_transactions (nunca una URL sola). */
    voucherReference: text("voucher_reference"),
    invoiceId: uuid("invoice_id").references(() => invoices.id),
    status: operatingExpenseStatusEnum("status").notNull().default('PENDING_APPROVAL'),

    requestedBy: text("requested_by").notNull().references(() => users.id),
    approvedBy: text("approved_by").references(() => users.id),
    approvalNotes: text("approval_notes"),

    paidAt: timestamp("paid_at"),

    /**
     * Cómo se pagó (A4.1). NULLABLE: los gastos ya capturados no lo declaran y
     * un default los haría afirmar una forma de pago que nadie eligió.
     *
     * Existe por la regla de deducibilidad del artículo 27-III de la LISR: un
     * gasto en efectivo de más de $2,000 MXN **no es deducible**. Sin esta
     * columna, Control Interno no podía distinguir el gasto que le cuesta
     * impuestos al grupo del que no.
     */
    paymentMethod: expensePaymentMethodEnum("payment_method"),

    /** IVA acreditable del gasto, en centavos. NULLABLE: `null` ≠ cero. */
    taxAmount: integer("tax_amount"),
    /** IEPS documentado en el gasto (centavos). */
    iepsCents: integer("ieps_cents").default(0).notNull(),
    /** Retención de ISR (arrendamiento, honorarios, RESICO) en centavos. */
    isrWithheldCents: integer("isr_withheld_cents").default(0).notNull(),
    /** Retención de IVA (ej. 2/3 de IVA en arrendamiento/servicios) en centavos. */
    ivaWithheldCents: integer("iva_withheld_cents").default(0).notNull(),

    /**
     * Quién marcó el gasto como pagado (A4.1).
     *
     * Antes esto se concatenaba como `"… · Pagado por Fulano"` al final de
     * `approvalNotes` —el propio código comentaba que lo hacía porque la columna
     * no existía— y Control Interno tenía que leer un nombre de una cadena de
     * texto libre para saber quién movió el dinero. Un nombre en una nota no es
     * una identidad: no se puede unir, no sobrevive a un cambio de nombre y no
     * distingue a dos personas homónimas.
     *
     * NO sustituye a `approvedBy`: quien autoriza y quien paga son roles
     * distintos, y esa distinción es la segregación de funciones.
     */
    paidBy: text("paid_by").references(() => users.id),

    /** Fecha de la operación a la que pertenece el gasto (ej. 2026-08-30 aunque se capture en Septiembre). */
    businessDate: date("business_date"),

    /** Campos de autorización de sobre-presupuesto (>100%) */
    overbudgetApprovedBy: text("overbudget_approved_by").references(() => users.id),
    overbudgetApprovedAt: timestamp("overbudget_approved_at"),

    dueDate: date("due_date"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    /**
     * FC-09 — clave compuesta para que un abono solo pueda apuntar a un gasto
     * de su misma empresa. `(company_id, id)` ya es único por la PK; se declara
     * explícitamente para habilitar la llave foránea compuesta del abono.
     */
    companyIdUnique: unique("operating_expenses_company_id_unique").on(table.companyId, table.id),
    invoiceIdx: index("operating_expenses_invoice_idx").on(table.invoiceId),
    companyFolioUnique: uniqueIndex("operating_expenses_company_folio_unique")
        .on(table.companyId, table.folio)
        .where(sql`${table.folio} IS NOT NULL`),
}));

/**
 * FC-09 — estado de una aplicación de pago (abono) de un gasto operativo.
 *
 * `PENDING` es una partida programada en tesorería que todavía no salió del
 * banco: no reduce el saldo ni genera póliza. `CONFIRMED` es el hecho de pago
 * con evidencia; es el único que descuenta saldo y se contabiliza. `FAILED`
 * conserva el intento rechazado sin salida definitiva.
 */
export const expensePaymentStatusEnum = pgEnum("expense_payment_status", ['PENDING', 'CONFIRMED', 'FAILED']);

/** Origen de la aplicación: captura manual o partida de una corrida de pago. */
export const expensePaymentSourceEnum = pgEnum("expense_payment_source", ['MANUAL', 'TREASURY']);

/**
 * Aplicaciones de pago de un gasto operativo, con importes parciales.
 *
 * Antes, marcar un gasto como pagado espejaba `PAID` sobre el documento
 * completo y no quedaba rastro del abono ni de su importe. Este libro conserva
 * cada aplicación: dos pagos de 10,000 y 5,000 contra un gasto de 34,800 no son
 * dos gastos, son dos abonos que dejan 19,800 pendientes. El guard de la
 * migración 0131 rechaza que la suma confirmada exceda el gasto y que una
 * aplicación confirmada se edite o se borre.
 *
 * `accountingJournalId` es la póliza del pago. Puede quedar en `null` con
 * `pendingReason` cuando falta regla, cuenta o fecha: el hecho operativo queda
 * registrado y FC-10 lo reintenta. `paymentRunItemId` liga el abono con la
 * partida de tesorería que lo originó, sin duplicar la partida.
 */
export const expensePayments = pgTable("expense_payments", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    expenseId: uuid("expense_id").notNull(),

    amountCents: integer("amount_cents").notNull(),
    paidAt: date("paid_at").notNull(),
    paymentMethod: expensePaymentMethodEnum("payment_method"),

    status: expensePaymentStatusEnum("status").default('PENDING').notNull(),
    source: expensePaymentSourceEnum("source").notNull(),

    /** Partida de tesorería que originó el abono (solo `TREASURY`). */
    paymentRunItemId: uuid("payment_run_item_id").references(() => paymentRunItems.id),

    /** Póliza del pago; `null` mientras el hecho contable está pendiente. */
    accountingJournalId: uuid("accounting_journal_id"),
    pendingReason: text("pending_reason"),

    /** Folio/rastro del comprobante con que se confirmó el pago. */
    reference: text("reference"),
    /** Motivo del rechazo bancario; solo en `FAILED`. */
    failureReason: text("failure_reason"),

    createdBy: text("created_by").notNull().references(() => users.id),
    confirmedBy: text("confirmed_by").references(() => users.id),
    confirmedAt: timestamp("confirmed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    companyIdUnique: unique("expense_payments_company_id_unique").on(table.companyId, table.id),
    expenseFk: foreignKey({ name: "expense_payments_expense_fk", columns: [table.companyId, table.expenseId],
        foreignColumns: [operatingExpenses.companyId, operatingExpenses.id] }),
    journalFk: foreignKey({ name: "expense_payments_journal_fk", columns: [table.companyId, table.accountingJournalId],
        foreignColumns: [accountingJournals.companyId, accountingJournals.id] }),
    /** Una partida de tesorería produce a lo sumo una aplicación. */
    runItemUnique: uniqueIndex("expense_payments_run_item_unique").on(table.companyId, table.paymentRunItemId)
        .where(sql`${table.paymentRunItemId} IS NOT NULL`),
    expenseIdx: index("expense_payments_expense_idx").on(table.companyId, table.expenseId, table.status),
    amountCheck: check("expense_payments_amount_check", sql`${table.amountCents} > 0 AND ${table.amountCents} <= 2147483647`),
    statusCheck: check("expense_payments_status_check", sql`${table.status} IN ('PENDING','CONFIRMED','FAILED')`),
    sourceCheck: check("expense_payments_source_check", sql`${table.source} IN ('MANUAL','TREASURY')`),
    settlementCheck: check("expense_payments_settlement_check", sql`
        (${table.status} = 'PENDING' AND ${table.confirmedBy} IS NULL AND ${table.confirmedAt} IS NULL
          AND ${table.failureReason} IS NULL)
        OR (${table.status} = 'CONFIRMED' AND ${table.confirmedBy} IS NOT NULL AND ${table.confirmedAt} IS NOT NULL
          AND ${table.failureReason} IS NULL)
        OR (${table.status} = 'FAILED' AND ${table.confirmedBy} IS NULL AND ${table.confirmedAt} IS NULL
          AND ${table.failureReason} IS NOT NULL)`),
    sourceLinkCheck: check("expense_payments_source_link_check", sql`
        (${table.source} = 'TREASURY') = (${table.paymentRunItemId} IS NOT NULL)`),
    referenceCheck: check("expense_payments_reference_check", sql`${table.reference} IS NULL OR
        (${table.reference} = btrim(${table.reference}) AND length(${table.reference}) BETWEEN 1 AND 200)`),
    pendingReasonCheck: check("expense_payments_pending_reason_check", sql`${table.pendingReason} IS NULL OR
        (${table.pendingReason} = btrim(${table.pendingReason}) AND length(${table.pendingReason}) BETWEEN 1 AND 500)`),
    failureReasonCheck: check("expense_payments_failure_reason_check", sql`${table.failureReason} IS NULL OR
        (${table.failureReason} = btrim(${table.failureReason}) AND length(${table.failureReason}) BETWEEN 1 AND 500)`),
    journalLinkCheck: check("expense_payments_journal_link_check", sql`
        ${table.accountingJournalId} IS NULL OR ${table.status} = 'CONFIRMED'`),
    tenantPolicy: pgPolicy("expense_payments_tenant", { for: "all", to: "public",
        using: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid`,
        withCheck: sql`${table.companyId} = nullif(current_setting('app.current_company_id', true),'')::uuid` }),
})).enableRLS();

export const expenseAuthorizationRules = pgTable("expense_authorization_rules", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),

    minAmount: integer("min_amount").notNull(), // in cents
    maxAmount: integer("max_amount"), // in cents (null = infinite)
    approverRole: text("approver_role").notNull(), // 'GERENTE' | 'DIRECTOR_OPS' | 'OWNER'

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ---------------------------------------------------------------------------
// Post-Fase 10 (T21): Módulo de Distribución de Propinas Auditable
// ---------------------------------------------------------------------------

export const propinaStatusEnum = pgEnum("propina_status", ['CALCULATED', 'DISBURSED']);

export const propinas = pgTable("propinas", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),

    businessDate: date("business_date").notNull(),
    shift: salesCutShiftEnum("shift").notNull(),
    totalPoolCents: integer("total_pool_cents").notNull(), // Total cash tip pool in cents
    distributedCents: integer("distributed_cents").notNull(), // Sum of assigned amounts

    status: propinaStatusEnum("status").notNull().default('CALCULATED'),
    registeredBy: text("registered_by").notNull().references(() => users.id),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    propinasBranchDateShiftUnique: uniqueIndex("propinas_branch_date_shift_unique").on(
        table.companyId,
        table.branchId,
        table.businessDate,
        table.shift
    ),
}));

export const propinaAsignaciones = pgTable("propina_asignaciones", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    propinaId: uuid("propina_id").notNull().references(() => propinas.id),
    userId: text("user_id").notNull().references(() => users.id),

    hoursWorked: numeric("hours_worked").notNull().default('0'),
    points: numeric("points").notNull().default('1.0'),
    assignedAmountCents: integer("assigned_amount_cents").notNull(), // Amount for employee in cents

    paidAt: timestamp("paid_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});



// ---------------------------------------------------------------------------
// P&L Fase 3.3 — Congelado del P&L operativo por sucursal.
//
// El food cost se valoriza AL MOMENTO DEL CÁLCULO contra `inventory_items`,
// porque `inventory_movements` no guarda el costo del momento. Eso significa
// que recalcular una semana pasada puede dar un número distinto si el costo de
// un ítem cambió — y la tendencia semana-a-semana se movería sola.
//
// Al cerrar el período se persiste el `BranchPnL` completo (con la procedencia
// de cada renglón) para que el histórico sea estable y comparable.
//
// Decisión P3 de docs/plan-pnl-real.md: tabla propia y no `executiveState`,
// que es caché de engines y tiene otro ciclo de vida.
// ---------------------------------------------------------------------------
export const pnlSnapshots = pgTable("pnl_snapshots", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),

    /** Período cerrado, inclusive en ambos extremos. */
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),

    // Renglones congelados (centavos). Se guardan planos además del JSON para
    // poder graficar la tendencia sin deserializar cada fila.
    salesCents: integer("sales_cents").notNull(),
    foodCostCents: integer("food_cost_cents").notNull(),
    wasteCents: integer("waste_cents").notNull(),
    laborCostCents: integer("labor_cost_cents").notNull(),
    operatingExpensesCents: integer("operating_expenses_cents").notNull(),
    operatingProfitCents: integer("operating_profit_cents").notNull(),

    /** Procedencia del renglón más débil: MEASURED | DERIVED | SECTOR_DEFAULT | NO_DATA. */
    weakestLine: text("weakest_line").notNull(),

    /** `BranchPnL` completo, con `source`, `coveragePercent` y `note` por renglón. */
    lines: jsonb("lines").notNull(),

    /**
     * Comisiones por canal (Fase 4). NULLABLE, a diferencia de los otros
     * renglones: los snapshots congelados antes de que existiera esta columna
     * no tenían la línea, y escribirles un cero afirmaría que ese período no
     * pagó comisiones. `null` se lee como "este snapshot es anterior al
     * renglón", que es la verdad.
     */
    commissionCents: integer("commission_cents"),

    /** Método de costeo vigente al congelar, para poder explicar el número después. */
    costingMethod: text("costing_method"),

    /** FC-16 — vínculo con la versión de cierre contable que originó el snapshot. */
    accountingCloseId: uuid("accounting_close_id"),
    closeVersion: integer("close_version"),

    frozenAt: timestamp("frozen_at").defaultNow().notNull(),
    frozenBy: text("frozen_by").references(() => users.id),
}, (table) => ({
    // Un snapshot por sucursal y período: recongelar actualiza, no duplica.
    pnlSnapshotUnique: uniqueIndex("pnl_snapshot_branch_period_unique").on(
        table.branchId,
        table.periodStart,
        table.periodEnd
    ),
    pnlSnapshotCompanyPeriodIdx: index("pnl_snapshots_company_period_idx").on(
        table.companyId,
        table.periodEnd
    ),
}));


// ---------------------------------------------------------------------------
// Fase 4 — Tarifas de comisión por canal (decisión D1, opción (a)).
//
// El sistema no tiene ningún monto NETO de venta: `daily_sales_cuts.aggregator_sales`
// es un mapa canal→centavos BRUTOS, y `card_sales` es lo que el POS declaró, no
// lo que la terminal depositó. Así que la comisión no se puede medir; se calcula
// con la tarifa negociada, y el renglón del P&L se etiqueta `ESTIMATED`.
//
// Dos decisiones que parecen detalles y no lo son:
//
//  - **Puntos base, no porcentaje flotante.** Las tarifas se negocian en bps
//    ("Rappi nos quedó en 27.50%") y un `numeric` con redondeo distinto por
//    motor mueve el total del mes cuando se multiplica por el volumen.
//  - **Versionado por `effective_from`, no un solo renglón editable.** Un corte
//    se valúa con la tarifa vigente en SU `business_date`. Editar la tarifa en
//    su lugar recalcularía meses ya cerrados con la tasa nueva, que es
//    exactamente el histórico-que-se-mueve-solo que `pnl-snapshot-service`
//    documenta para el food cost.
// ---------------------------------------------------------------------------
export const channelCommissionRates = pgTable("channel_commission_rates", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),

    /**
     * Clave del canal: `tpv`, `mostrador` o la llave de agregador que produce
     * `matchAggregatorLabel` (`rappi`, `uber`, `didi`, …). Texto y no enum
     * porque la lista de agregadores la manda `pos-column-aliases.ts` y crece
     * con el mercado; un enum obligaría a una migración por cada repartidor
     * nuevo. La lista canónica vive en `lib/services/commission-types.ts`.
     */
    channel: text("channel").notNull(),

    /**
     * Sucursal a la que aplica la tarifa. `null` = tarifa del grupo (A6.1).
     *
     * `channel_commission_rates` era por empresa: un grupo que abrió su sucursal
     * 12 con una tarifa de arranque distinta —lo normal cuando el agregador
     * quiere entrar a una plaza nueva— no la podía representar, y la comisión de
     * esa sucursal salía con la tarifa de las otras once. La resolución prefiere
     * la tarifa de la sucursal y cae a la del grupo.
     */
    branchId: uuid("branch_id").references(() => branches.id),

    /** Tarifa en puntos base: 2750 = 27.50%. */
    rateBps: integer("rate_bps").notNull(),

    /**
     * IVA sobre la comisión, en puntos base (A6.1). Default 1600 = 16%.
     *
     * El agregador cobra su comisión **más** IVA: una tarifa del 27.5% le cuesta
     * al restaurante 31.9% de la venta. El cálculo anterior no lo modelaba, así
     * que el renglón de comisiones del P&L venía corto justo en el canal que
     * decide si el delivery gana o pierde. `0` para el caso en que la
     * contraprestación no cause IVA.
     */
    vatBps: integer("vat_bps").default(1600).notNull(),

    /** Primer día de negocio al que aplica esta tarifa (inclusive). */
    effectiveFrom: date("effective_from").notNull(),

    /** Contexto de la negociación: "renegociado tras el volumen de diciembre". */
    notes: text("notes"),

    createdBy: text("created_by").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    // Una sola tarifa por canal y fecha de vigencia: re-capturar la misma
    // vigencia corrige la tasa en vez de crear una segunda verdad para el
    // mismo día.
    // Un solo índice: el único ya sirve la resolución por (company, canal,
    // fecha), que es la ÚNICA consulta que hace `commission-service`. Un
    // segundo índice sobre las mismas tres columnas se mantiene en cada
    // escritura sin ganar una sola lectura.
    // Dos índices y no uno, por la misma razón que en `cash_flow_assumptions`:
    // Postgres trata los NULL como distintos entre sí, así que un único índice
    // sobre (company, channel, branch, fecha) dejaría capturar dos veces la
    // tarifa **del grupo** para la misma vigencia — dos verdades para el mismo
    // día. El parcial cierra ese hueco.
    channelCommissionRateUnique: uniqueIndex("channel_commission_rate_unique")
        .on(table.companyId, table.channel, table.branchId, table.effectiveFrom)
        .where(sql`${table.branchId} IS NOT NULL`),
    channelCommissionRateGroupUnique: uniqueIndex("channel_commission_rate_group_unique")
        .on(table.companyId, table.channel, table.effectiveFrom)
        .where(sql`${table.branchId} IS NULL`),
}));


// ---------------------------------------------------------------------------
// Conteo físico — resultado por ítem, fuera del blob JSON.
//
// Hasta ahora el resultado de un conteo vivía sólo en `workflow_instances.data`
// (`results[]`), lo que impide cruzarlo por ítem/fecha sin deserializar cada
// instancia. Esta tabla lo saca a filas consultables; el blob se mantiene tal
// cual para no romper la página de resultados ni `applyStockCountAdjustments`,
// que sigue siendo el único punto que escribe ajustes de inventario.
//
// Cantidades en `numeric(12,4)`: contar 2.5 kg debe guardar 2.5, no 2.
// ---------------------------------------------------------------------------
export const stockCounts = pgTable("stock_counts", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    itemId: uuid("item_id").notNull().references(() => inventoryItems.id),

    /** Instancia de workflow que originó el conteo. Null = captura manual/import. */
    workflowInstanceId: uuid("workflow_instance_id"),

    /** Cantidad física capturada por quien contó. */
    countedQuantity: numeric("counted_quantity", { precision: 12, scale: 4 }).notNull(),
    /** Stock que el sistema creía tener al momento de contar. */
    systemQuantity: numeric("system_quantity", { precision: 12, scale: 4 }).notNull(),

    evidenceUrl: text("evidence_url"),
    countedBy: text("counted_by").references(() => users.id),

    /** Día del conteo (no timestamp): la varianza diaria se agrupa por fecha. */
    countDate: date("count_date").notNull(),

    createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
    // Idempotencia (AD-4): completar la misma instancia dos veces no duplica
    // filas. Parcial porque las capturas sin instancia sí pueden repetirse.
    stockCountInstanceItemUnique: uniqueIndex("stock_counts_instance_item_unique")
        .on(table.workflowInstanceId, table.itemId)
        .where(sql`${table.workflowInstanceId} IS NOT NULL`),
    stockCountsBranchDateIdx: index("stock_counts_branch_date_idx").on(
        table.branchId,
        table.countDate.desc()
    ),
}));

// ---------------------------------------------------------------------------
// `inventory_snapshots` — el cierre contable diario del stock calculado vs
// contado por SKU de alto valor (T7, `tasks/plan-conteo-produccion-merma.md`).
//
// Hoy el stock se deriva en vivo con `SUM(inventory_batches.currentQuantity
// WHERE status='AVAILABLE')`; el snapshot congela ese cálculo por fecha y lo
// cruza con el último conteo físico del día. `variance` (contado − calculado)
// es una columna generada STORED: la deriva real —merma no capturada, robos,
// errores— queda expuesta en vez de desaparecer entre reportes.
//
// Cantidades en `numeric(12,4)` (AD-6): un SKU que se compra en KG puede
// moverse en fracciones; la conversión a `integer` ocurre sólo en la frontera
// con `inventory_batches.currentQuantity`.
// ---------------------------------------------------------------------------
export const inventorySnapshots = pgTable("inventory_snapshots", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    itemId: uuid("item_id").notNull().references(() => inventoryItems.id),

    /** Día del snapshot: una fila por (sucursal, ítem, fecha). */
    snapshotDate: date("snapshot_date").notNull(),

    /** Stock que el sistema cree tener: suma de lotes AVAILABLE del día. */
    calculatedStock: numeric("calculated_stock", { precision: 12, scale: 4 }).notNull(),
    /** Último stock contado físicamente ese día. Null = aún no se contó. */
    countedStock: numeric("counted_stock", { precision: 12, scale: 4 }),

    /**
     * contado − calculado. Negativo = faltante (merma/robo/error no capturado);
     * positivo = sobrante. GENERATED STORED: no puede divergir de sus insumos.
     */
    variance: numeric("variance", { precision: 12, scale: 4 }).generatedAlwaysAs(
        sql`(counted_stock - calculated_stock)`
    ),

    createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
    // Idempotencia (AD-4): correr el snapshot 2× el mismo día actualiza, no duplica.
    inventorySnapshotUnique: uniqueIndex("inventory_snapshots_unique").on(
        table.companyId,
        table.branchId,
        table.itemId,
        table.snapshotDate
    ),
    inventorySnapshotsBranchDateIdx: index("inventory_snapshots_branch_date_idx").on(
        table.branchId,
        table.snapshotDate.desc()
    ),
}));

// ---------------------------------------------------------------------------
// Payroll / Nómina
// ---------------------------------------------------------------------------

export const payrollRuns = pgTable("payroll_runs", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    status: text("status").notNull().default('DRAFT'), // DRAFT, PROCESSING, COMPLETED, ERROR
    /** Año fiscal del aguinaldo cuando el run es de nómina extraordinaria (c_TipoNomina E); NULL = run ordinario. */
    aguinaldoFiscalYear: integer("aguinaldo_fiscal_year"),
    /** Autorización versionada; NULL en corridas legacy/ordinarias, nunca se reconstruye desde datos vivos. */
    aguinaldoSnapshot: jsonb("aguinaldo_snapshot").$type<AguinaldoSnapshotCabecera>(),
    /** NOM-03: control optimista y snapshot inmutable de nómina ordinaria. */
    snapshotVersion: integer("snapshot_version").notNull().default(0),
    inputFingerprint: text("input_fingerprint"),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at"),
    ordinarySnapshot: jsonb("ordinary_snapshot"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    /** Idempotencia del run de aguinaldo: un run por empresa y año causado. */
    AguinaldoAnualPorEmpresaIdx: uniqueIndex("payroll_runs_company_aguinaldo_year_unique")
        .on(table.companyId, table.aguinaldoFiscalYear)
        .where(sql`${table.aguinaldoFiscalYear} is not null`),
}));

export const payrollPayslips = pgTable("payroll_payslips", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    runId: uuid("run_id").notNull().references(() => payrollRuns.id, { onDelete: 'cascade' }),
    userId: text("user_id").notNull().references(() => users.id),
    /** Cálculo autorizado por empleado antes de contactar al proveedor; no confirma pago. */
    aguinaldoSnapshot: jsonb("aguinaldo_snapshot").$type<AguinaldoEmpleadoSnapshot>(),
    
    baseSalaryCents: integer("base_salary_cents").notNull().default(0),
    propinasCents: integer("propinas_cents").notNull().default(0),
    holidayPayCents: integer("holiday_pay_cents").notNull().default(0),
    overtimePayCents: integer("overtime_pay_cents").notNull().default(0),
    /** Aguinaldo timbrado en este payslip (CFDI 002, nómina extraordinaria); 0 en nómina ordinaria. */
    aguinaldoCents: integer("aguinaldo_cents").notNull().default(0),
    bonusesCents: integer("bonuses_cents").notNull().default(0),
    isrRetenidoCents: integer("isr_retenido_cents").notNull().default(0),
    imssObreroCents: integer("imss_obrero_cents").notNull().default(0),
    infonavitObreroCents: integer("infonavit_obrero_cents").notNull().default(0),
    loanDeductionsCents: integer("loan_deductions_cents").notNull().default(0),
    totalPercepcionesCents: integer("total_percepciones_cents").notNull().default(0),
    totalDeduccionesCents: integer("total_deducciones_cents").notNull().default(0),
    netPayCents: integer("net_pay_cents").notNull().default(0),
    /** NOM-03/NOM-04.a: recibo congelado al aprobar; recibo y exportación consumen esta misma fuente. */
    ordinarySnapshot: jsonb("ordinary_snapshot"),
    
    cfdiUuid: text("cfdi_uuid"),
    cfdiStatus: text("cfdi_status"),
    selloDigital: text("sello_digital"),
    
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    /** No impone unicidad retroactiva a recibos históricos que necesitan revisión. */
    aguinaldoSnapshotEmpleadoUnique: uniqueIndex("payroll_payslips_aguinaldo_snapshot_employee_unique")
        .on(table.runId, table.userId).where(sql`${table.aguinaldoSnapshot} is not null`),
}));

/**
 * Task 11 plan-aguinaldo — bitácora de dispersión de excedente en efectivo.
 *
 * Cuando `aguinaldoBase = EFFECTIVE` y el salario efectivo excede el registrado,
 * la parte del aguinaldo que excede lo timbrable se paga FUERA de nómina: se
 * registra aquí con empleado, monto, fecha, autorizador y motivo — SIN CFDI.
 * Nunca se disfraza de percepción timbrada: esta bitácora es prueba de la
 * dispersión real para defensa laboral (J. 1a./J. 24/2023: base de salario real)
 * y para el cierre contable, no una percepción fiscal.
 *
 * `runId` NULL con `source = MANUAL`: dispersión manual posterior registrada
 * desde la UI (acción POST de la API de Task 6), sin run asociado.
 */
export const payrollAguinaldoDispersiones = pgTable("payroll_aguinaldo_dispersiones", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    runId: uuid("run_id").references(() => payrollRuns.id, { onDelete: 'set null' }),
    /** RUN = dispersada automáticamente al ejecutar el run; MANUAL = registrada después desde la UI. */
    source: text("source").notNull().default("RUN"), // RUN | MANUAL
    userId: text("user_id").notNull().references(() => users.id),
    anioFiscal: integer("anio_fiscal").notNull(),
    montoCents: integer("monto_cents").notNull(),
    /** Obligatorio: por qué se dispersó el excedente (trazable en juicio). */
    motivo: text("motivo").notNull(),
    fechaDispersion: timestamp("fecha_dispersion").defaultNow().notNull(),
    performedBy: text("performed_by").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
    anioEmpresaIdx: index("payroll_aguinaldo_dispersiones_company_year_idx")
        .on(table.companyId, table.anioFiscal, table.userId),
}));

/** NOM-02.c2 — Bonos e incidencias aprobadas de nómina con versionado e idempotencia. */
export const payrollAdjustments = pgTable("payroll_adjustments", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    userId: text("user_id").notNull().references(() => users.id),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    kind: text("kind").notNull(), // BONUS | INCIDENCE_EARNING | INCIDENCE_DEDUCTION
    conceptCode: text("concept_code").notNull(),
    conceptName: text("concept_name").notNull(),
    amountCents: integer("amount_cents").notNull(),
    taxTreatment: text("tax_treatment").notNull().default("FULLY_TAXABLE"), // FULLY_TAXABLE | EXEMPT | PARTIAL_EXEMPT
    exemptAmountCents: integer("exempt_amount_cents").notNull().default(0),
    status: text("status").notNull().default("PENDING"), // PENDING | APPROVED | REJECTED | CANCELLED
    appliedRunId: uuid("applied_run_id").references(() => payrollRuns.id, { onDelete: "set null" }),
    version: integer("version").notNull().default(1),
    idempotencyKey: text("idempotency_key").notNull(),
    approvedBy: text("approved_by"),
    approvedAt: timestamp("approved_at"),
    cancelledBy: text("cancelled_by"),
    cancelledAt: timestamp("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    companyIdempotencyUnique: uniqueIndex("payroll_adjustments_company_idem_unique")
        .on(table.companyId, table.idempotencyKey),
    companyPeriodUserIdx: index("payroll_adjustments_company_period_user_idx")
        .on(table.companyId, table.userId, table.periodStart, table.periodEnd),
}));

/** NOM-02.d3 — Préstamos y descuentos autorizados con saldo, límite legal y trazabilidad. */
export const payrollLoans = pgTable("payroll_loans", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    userId: text("user_id").notNull().references(() => users.id),
    loanType: text("loan_type").notNull(), // COMPANY_LOAN | SALARY_ADVANCE | INFONAVIT | FONACOT | ALIMONY | OTHER_AUTHORIZED
    satDeductionCode: text("sat_deduction_code").notNull().default("004"),
    conceptName: text("concept_name").notNull(),
    principalCents: integer("principal_cents").notNull(),
    remainingBalanceCents: integer("remaining_balance_cents").notNull(),
    installmentCents: integer("installment_cents").notNull(),
    maxDeductionPct: integer("max_deduction_pct").notNull().default(30),
    status: text("status").notNull().default("ACTIVE"), // ACTIVE | PAUSED | PAID_OFF | CANCELLED
    authorizedBy: text("authorized_by").notNull(),
    authorizedAt: timestamp("authorized_at").defaultNow().notNull(),
    reason: text("reason").notNull(),
    cancelledBy: text("cancelled_by"),
    cancelledAt: timestamp("cancelled_at"),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    companyUserStatusIdx: index("payroll_loans_company_user_status_idx")
        .on(table.companyId, table.userId, table.status),
}));

/** NOM-02.d3 — Historial de cuotas aplicadas por período (impide doble cobro por período). */
export const payrollLoanInstallments = pgTable("payroll_loan_installments", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    loanId: uuid("loan_id").notNull().references(() => payrollLoans.id),
    userId: text("user_id").notNull().references(() => users.id),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    runId: uuid("run_id").references(() => payrollRuns.id, { onDelete: "set null" }),
    scheduledCents: integer("scheduled_cents").notNull(),
    appliedCents: integer("applied_cents").notNull(),
    balanceBeforeCents: integer("balance_before_cents").notNull(),
    balanceAfterCents: integer("balance_after_cents").notNull(),
    status: text("status").notNull().default("APPLIED"), // APPLIED | ADJUSTED | REVERSED
    createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => ({
    uniqueAppliedPerPeriod: uniqueIndex("payroll_loan_installments_applied_period_unique")
        .on(table.companyId, table.loanId, table.periodStart, table.periodEnd)
        .where(sql`${table.status} = 'APPLIED'`),
    companyPeriodUserIdx: index("payroll_loan_installments_company_period_user_idx")
        .on(table.companyId, table.userId, table.periodStart, table.periodEnd),
}));

// ---------------------------------------------------------------------------
// Cierre Financiero Mensual, Cajeros por Corte y Liquidación de Agregadores
// ---------------------------------------------------------------------------

export const financialPeriodStatusEnum = pgEnum("financial_period_status", ['OPEN', 'CLOSED']);

export const financialPeriods = pgTable("financial_periods", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    /** Fase 4.1 — periodo financiero mensual segmentado por razón social (RFC). */
    legalEntityId: uuid("legal_entity_id"),
    year: integer("year").notNull(),
    month: integer("month").notNull(), // 1 a 12
    status: financialPeriodStatusEnum("status").notNull().default('OPEN'),
    closeVersion: integer("close_version").notNull().default(0),
    closedAt: timestamp("closed_at"),
    closedBy: text("closed_by").references(() => users.id),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenedBy: text("reopened_by").references(() => users.id),
    reopenReason: text("reopen_reason"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
}, (table) => ({
    companyEntityYearMonthUnique: uniqueIndex("financial_periods_company_entity_year_month_unique")
        .on(table.companyId, table.legalEntityId, table.year, table.month)
        .where(sql`${table.legalEntityId} IS NOT NULL`),
    companyNullEntityYearMonthUnique: uniqueIndex("financial_periods_company_null_entity_year_month_unique")
        .on(table.companyId, table.year, table.month)
        .where(sql`${table.legalEntityId} IS NULL`),
    legalEntityFk: foreignKey({
        name: "financial_periods_legal_entity_fk",
        columns: [table.companyId, table.legalEntityId],
        foreignColumns: [legalEntities.companyId, legalEntities.id],
    }),
    companyIdx: index("financial_periods_company_idx").on(table.companyId),
}));

export const salesCutCashiers = pgTable("sales_cut_cashiers", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    salesCutId: uuid("sales_cut_id").notNull().references(() => dailySalesCuts.id, { onDelete: 'cascade' }),
    cashierName: text("cashier_name").notNull(),
    cashierUserId: text("cashier_user_id").references(() => users.id),
    declaredCashCents: integer("declared_cash_cents").notNull(),
    expectedCashCents: integer("expected_cash_cents"),
    varianceCents: integer("variance_cents"),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const aggregatorSettlementStatusEnum = pgEnum("aggregator_settlement_status", ['PENDING', 'RECONCILED', 'DISCREPANCY']);

export const aggregatorSettlements = pgTable("aggregator_settlements", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").notNull().references(() => branches.id),
    channel: text("channel").notNull(), // 'rappi', 'ubereats', 'didi', etc.
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    grossSalesCents: integer("gross_sales_cents").notNull(),
    commissionCents: integer("commission_cents").notNull(),
    netDepositedCents: integer("net_deposited_cents").notNull(),
    /** BAN-05: cuenta bancaria destino donde debe aterrizar la liquidación del agregador. */
    destinationBankAccountId: uuid("destination_bank_account_id"),
    posSalesCents: integer("pos_sales_cents"),
    varianceCents: integer("variance_cents"),
    status: aggregatorSettlementStatusEnum("status").notNull().default('PENDING'),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// ═══════════════════════════════════════════════════════════════════════════
// IMSS — circuito afiliatorio (tasks/plan-imss.md, Fase 1)
//
// Un MOVIMIENTO por empleado y por tipo, no un campo de estado en el perfil:
// el estado afiliatorio es el último movimiento (decisión 1). Un ARCHIVO
// generado contiene N movimientos (decisión 2), que es el modelo real del
// IMSS: un envío = N movimientos.
//
// `generar ≠ registrar` (decisión 3): nada llega a CONFIRMADO por generar el
// archivo; sólo lo confirma un humano con el folio de acuse del IDSE.
// ═══════════════════════════════════════════════════════════════════════════

export const imssMovementTypeEnum = pgEnum("imss_movement_type", ['ALTA', 'BAJA', 'MOD_SALARIO']);
export const imssMovementStatusEnum = pgEnum("imss_movement_status", ['PENDIENTE', 'EN_ARCHIVO', 'CONFIRMADO', 'RECHAZADO']);
export const imssFileStatusEnum = pgEnum("imss_file_status", ['GENERADO', 'ENVIADO', 'ACEPTADO', 'RECHAZADO']);

/**
 * Un archivo generado (`.txt` IDSE o SUA). `contentSha256` es la llave de
 * deduplicación: reenviar exactamente lo mismo no crea un archivo nuevo.
 * El binario se conserva en R2 (`storageKey`); si el entorno no tiene R2,
 * `contentUnavailable` lo declara para que nadie ofrezca una descarga que no
 * existe.
 */
export const imssFiles = pgTable("imss_files", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    branchId: uuid("branch_id").references(() => branches.id),
    layout: text("layout").notNull(),                    // 'IDSE' | 'SUA'
    layoutVersion: text("layout_version").notNull(),     // 'IDSE_2025_v1' | 'SUA_AFIL_v1'
    movementType: imssMovementTypeEnum("movement_type"),
    fechaMovimiento: date("fecha_movimiento").notNull(),
    fileName: text("file_name").notNull(),
    contentSha256: text("content_sha256").notNull(),
    lineCount: integer("line_count").notNull(),
    status: imssFileStatusEnum("status").notNull().default('GENERADO'),
    acuseFolio: text("acuse_folio"),
    acuseReceivedAt: timestamp("acuse_received_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    storageKey: text("storage_key"),
    contentUnavailable: boolean("content_unavailable").notNull().default(false),
    generatedBy: text("generated_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
    // Reenviar el mismo contenido no duplica el archivo ni el acuse.
    imssFilesCompanyShaUnique: uniqueIndex("imss_files_company_sha_unique")
        .on(table.companyId, table.contentSha256),
    imssFilesCompanyCreatedIdx: index("imss_files_company_created_idx")
        .on(table.companyId, table.createdAt),
    imssFilesCompanyFechaIdx: index("imss_files_company_fecha_idx")
        .on(table.companyId, table.fechaMovimiento),
}));

/**
 * Un movimiento afiliatorio de un empleado. `effectiveDate` es la fecha del
 * hecho (alta = `hireDate`, baja = `terminationDate`, modificación = fecha
 * capturada) y es parte de la llave de idempotencia junto con empresa, empleado
 * y tipo: correr `ensurePendingMovements` dos veces no duplica nada.
 *
 * `baseSalaryCents` / `sdiCents` son SNAPSHOT al momento del movimiento: si el
 * contrato cambia después, el archivo ya enviado sigue siendo auditable.
 */
export const imssMovements = pgTable("imss_movements", {
    id: uuid("id").default(sql`gen_random_uuid()`).primaryKey().notNull(),
    companyId: uuid("company_id").notNull().references(() => companies.id),
    userId: text("user_id").notNull().references(() => users.id),
    fileId: uuid("file_id").references(() => imssFiles.id),
    movementType: imssMovementTypeEnum("movement_type").notNull(),
    movementCode: text("movement_code").notNull(),       // '08' alta | '02' baja | '07' mod. salario
    effectiveDate: date("effective_date").notNull(),
    registroPatronal: text("registro_patronal"),
    baseSalaryCents: integer("base_salary_cents"),
    sdiCents: integer("sdi_cents"),
    status: imssMovementStatusEnum("status").notNull().default('PENDIENTE'),
    /** Por qué NO se puede armar: 'SIN_NSS' | 'SIN_CURP' | 'SIN_RFC' | 'SIN_SALARIO_BASE' | 'SIN_REGISTRO_PATRONAL'. */
    blockedReason: text("blocked_reason"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => ({
    imssMovementsIdempotencyUnique: uniqueIndex("imss_movements_idempotency_unique")
        .on(table.companyId, table.userId, table.movementType, table.effectiveDate),
    imssMovementsCompanyUserIdx: index("imss_movements_company_user_idx")
        .on(table.companyId, table.userId),
    imssMovementsCompanyStatusIdx: index("imss_movements_company_status_idx")
        .on(table.companyId, table.status),
    imssMovementsCompanyEffectiveDateIdx: index("imss_movements_company_effective_date_idx")
        .on(table.companyId, table.effectiveDate),
}));

export * from "./schema/labor-reforms";
