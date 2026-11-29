import { inngest } from "@/lib/inngest/client";
import { generateDueMaintenanceOrders } from "@/lib/services/maintenance-schedule-service";

/**
 * OPE-01.b — Cron durable de generación de órdenes de mantenimiento recurrente.
 * Idempotente por `(company_id, schedule_id, occurrence_key)`: reintentos tras
 * caída nunca duplican ni pierden órdenes.
 */
export const cronMaintenanceSchedules = inngest.createFunction(
  {
    id: "cron-maintenance-schedules",
    triggers: [{ cron: "0 * * * *" }],
    retries: 3,
  },
  async ({ step }) => {
    return await step.run("generate-due-maintenance-orders", () =>
      generateDueMaintenanceOrders({}),
    );
  },
);
