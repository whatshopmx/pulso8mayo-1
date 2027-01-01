export { cronExecuteSchedules } from "./cron-execute-schedules";
export { cronCheckOverdue } from "./cron-check-overdue";
export { cronWorkflowReminders } from "./cron-workflow-reminders";
// cron-overdue-workflows eliminado: duplicaba a cron-check-overdue (misma hora,
// mismo eventType workflow_overdue) con carrera de doble notificación. La lógica
// (join con plantilla para el nombre real + smart link) vive ahora en check-overdue.
export { cronSendReminders } from "./cron-send-reminders";
// INV-REM-10: cronInventoryChecks retirado porque duplicaba a cronStockCheck
// (ambos corrían en `0 */6 * * *` disparando StockAlertService.sendAlerts).
// La lógica unificada (empresas/sucursales activas, stock 0, INV-05 y
// caducidades 48h/24h/EXPIRED) vive ahora en cronStockCheck.
export { cronInventorySnapshot } from "./cron-inventory-snapshot";
export { cronCyclicCounts } from "./cron-cyclic-counts";
export { cronComplianceAlerts } from "./cron-compliance-alerts";
export { cronScheduledReports } from "./cron-scheduled-reports";
export { cronStockCheck } from "./cron-stock-check";
// Task 5 plan-loteprod-gaps (§6.4): vencimiento del tiempo de retención en línea.
export { cronHoldTimes } from "./cron-hold-times";
export { cronDocumentExpirationCheck } from "./cron-document-expiration-check";
export { cronBreakReminders } from "./cron-break-reminders";
export { cronPerformanceReminders } from "./cron-performance-reminders";
export { imssAlerts } from "./imss-alerts";
export { cronSalesCutReminder } from "./cron-sales-cut-reminder";
// A6.3 — revalidación mensual de CFDI ya conciliados contra el SAT.
export { cronCfdiRevalidation } from "./cron-cfdi-revalidation";
// A19/C15 — payables recurrentes estimados: generar la obligación del
// período y marcar INVOICED cuando el CFDI lincado llega.
export { cronRecurringPayables } from "./cron-recurring-payables";
export { checkFinancialAlerts } from "./check-financial-alerts";
// Task 8 plan-aguinaldo: recordatorio dic 1-19 de dispersión antes del 19-dic
// (Art. 87; multa Art. 1002), dedupe companyId+año.
export { cronAguinaldoReminder } from "./cron-aguinaldo-reminder";
export { cronKpiSnapshotsDaily, cronKpiSnapshotsWeekly, cronKpiSnapshotsMonthly } from "./cron-kpi-snapshots";

export { cronForecastCalculation } from "./cron-forecast-calculation";
export { cronAdvancedAlerts } from "./cron-advanced-alerts";
export { weeklyInsights } from "./weekly-insights";

// Migrated workflow functions (replacing workflow-sdk)
export { handleClockInWorkflowFn } from "./labor-workflows";
export { handleClockOutWorkflowFn } from "./labor-workflows";
export { handleBreakStartWorkflowFn } from "./labor-workflows";
export { handleBreakEndWorkflowFn } from "./labor-workflows";
export { handleIncidentWorkflowFn } from "./incident-escalation";
export { incidentEscalationChainFn } from "./incident-escalation";
export { incidentRemediationTimeoutFn } from "./incident-escalation";
export { stepReminderFn } from "./step-reminder";
export { executeWorkflowFn, triggerNextWorkflowFn } from "./workflow-executor";
export { announcementBroadcastFn } from "./announcement-broadcast";
export { processDomainEvent, processCorporateTwinUpdate } from "./operational-twin";
export { recalculateExecutiveTwin } from "./recalculate-executive-twin";
export { generateMorningBrief } from "./generate-morning-brief";
export { backfillEncryptEmployees } from "./backfill-encrypt-employees";
export { refreshEngines } from "./refresh-engines";
export { emergencyDepartureHandler } from "./emergency-departure-handler";

export { processWhatsAppMessageFn } from "./whatsapp-router";

export { notificationDispatchFn } from "./notification-dispatch";


export { workflowExtractorsFn } from "./workflow-extractors";
export { workflowCompletionRecoveryFn } from "./workflow-completion-recovery";

// Phase 0 / Control Core: proyección durable hacia `exceptions` y barrido SLA (EXC-03.b).
export { exceptionsSync } from "./exceptions-sync";
export { exceptionsSlaSweep } from "./exceptions-sla-sweep";
export { accountingPost, accountingRecoverySweep } from "./accounting-post";
export { cronAccountingMonthlyDepreciation } from "./accounting-depreciation";
export { cronMaintenanceSchedules } from "./cron-maintenance-schedules";
export { cronEquipmentWarranties } from "./cron-equipment-warranties";
export { cronLaborReformReminders } from "./cron-labor-reform-reminders";
