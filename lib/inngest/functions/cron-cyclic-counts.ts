import { inngest } from "@/lib/inngest/client";
import { createChildLogger } from "@/lib/logger";
import { runCyclicCountsForAllCompanies } from "@/lib/services/cyclic-count-service";

const logger = createChildLogger("cron:cyclic-counts");

/**
 * INV-CTL-06: cron diario de conteos cíclicos ABC (06:00 hora de México).
 *
 * Itera empresas `ACTIVE` × sucursales activas, crea a lo más un conteo por
 * sucursal/día asignado al gerente de la sucursal y registra el run idempotente.
 * Una sucursal sin gerente se omite sin bloquear a las demás.
 */
export const cronCyclicCounts = inngest.createFunction(
  {
    id: "cron-cyclic-counts",
    triggers: [{ cron: "TZ=America/Mexico_City 0 6 * * *" }],
    retries: 2,
  },
  async ({ step }) => {
    return await step.run("plan-cyclic-counts", async () => {
      try {
        const summary = await runCyclicCountsForAllCompanies();
        logger.info(
          {
            companies: summary.companies,
            branches: summary.branches,
            created: summary.created,
            alreadyRun: summary.alreadyRun,
            skippedNoManager: summary.skippedNoManager,
            skippedNoDue: summary.skippedNoDue,
            disabled: summary.disabled,
            failed: summary.failed,
          },
          "Cyclic counts cron completed",
        );
        return { success: true, status: "completed", ...summary };
      } catch (error) {
        logger.error({ error }, "Cyclic counts cron failed");
        return { success: false, error: String(error) };
      }
    });
  },
);
