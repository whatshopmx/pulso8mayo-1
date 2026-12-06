// M13 / T33: Inngest Cron Sales Cut Reminder
// Periodically checks if active branches have registered their daily sales cut.
// If missing, dispatches a notification with a Smart Link to the PWA upload page.

import { inngest } from "../client";
import { db } from "@/lib/db";
import { branches, dailySalesCuts, users } from "@/lib/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { NotificationQueue } from "@/lib/notifications/notification-queue";
import { getTenantOperatingConfig } from "@/lib/services/tenant-config-service";
import {
  computeCadenceWindow,
  resolveSalesMixCadence,
  shouldSendCadenceReminder,
} from "@/lib/inventory/sales-cadence";

export const cronSalesCutReminder = inngest.createFunction(
  {
    id: "cron-sales-cut-reminder",
    triggers: [{ cron: "0 * * * *" }],
    retries: 2,
  },
  async ({ step }) => {
    // 1. Fetch active branches
    const activeBranches = await step.run("fetch-branches", async () => {
      return db
        .select({
          id: branches.id,
          name: branches.name,
          companyId: branches.companyId,
          managerId: branches.managerId,
        })
        .from(branches);
    });

    if (activeBranches.length === 0) return { checked: 0 };

    const now = new Date();
    let missingCount = 0;

    for (const branch of activeBranches) {
      if (!branch.companyId) continue;
      await step.run(`check-sales-cut-${branch.id}`, async () => {
        const config = await getTenantOperatingConfig(branch.companyId!);
        const cadence = resolveSalesMixCadence(config.salesMixCadence);
        const window = computeCadenceWindow(cadence, now);

        const existing = await db
          .select({ id: dailySalesCuts.id })
          .from(dailySalesCuts)
          .where(
            and(
              eq(dailySalesCuts.companyId, branch.companyId!),
              eq(dailySalesCuts.branchId, branch.id),
              gte(dailySalesCuts.businessDate, window.startDate),
              lte(dailySalesCuts.businessDate, window.endDate),
            )
          )
          .limit(1);

        const shouldNotify = shouldSendCadenceReminder(cadence, now, existing.length > 0);
        if (shouldNotify && branch.managerId) {
          missingCount++;

          const smartLinkUrl = `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/dashboard/sales?branchId=${branch.id}`;

          await NotificationQueue.enqueue({
            userId: branch.managerId,
            title: "💰 Alerta: Corte de Ventas Faltante",
            message: `El ${window.label} de la sucursal ${branch.name} aún no se ha registrado.`,
            type: "warning",
            eventType: "sales_cut_missing",
            actionUrl: `/dashboard/sales?branchId=${branch.id}`,
            actionLabel: "Subir Corte",
            metadata: {
              branchName: branch.name,
              shift: "COMPLETO",
              cadence,
              businessDate: window.endDate,
              periodKey: window.periodKey,
              smartLinkUrl,
              // C35.2 / Task 14a: deduplicación alineada a la cadencia de la empresa.
              dedupeKey: `sales-cut-missing:${branch.id}:${window.periodKey}`,
            },
          });
        }
      });
    }

    return { checked: activeBranches.length, missingCount };
  }
);
