import { inngest } from "@/lib/inngest/client";
import { db } from "@/lib/db";
import { companies, kpiDefinitions, kpiSnapshotLogs } from "@/lib/db/schema";
import { kpiCalculator } from "@/lib/services/kpi-calculator";
import { eq, and, isNull } from "drizzle-orm";

const BUSINESS_TIMEZONE = "America/Mexico_City";

/**
 * Devuelve true sólo si la fecha civil en `timeZone` corresponde al último día del mes.
 * Evita que el cron `0 21 28-31 * *` inserte 4 snapshots MONTHLY duplicados.
 */
export function isLastDayOfMonthInTz(
  now: Date,
  timeZone: string = BUSINESS_TIMEZONE,
): boolean {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = Number(parts.find((p) => p.type === "year")?.value);
  const month = Number(parts.find((p) => p.type === "month")?.value);
  const day = Number(parts.find((p) => p.type === "day")?.value);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day === lastDay;
}

/**
 * Calcula [periodStart, periodEnd] para un snapshot sin desbordar de mes cuando
 * una semana cruza límite de mes o año.
 */
export function computeSnapshotPeriod(
  snapshotType: "DAILY" | "WEEKLY" | "MONTHLY",
  now: Date,
): { periodStart: Date; periodEnd: Date } {
  const periodStart = new Date(now.getTime());

  if (snapshotType === "DAILY") {
    periodStart.setHours(0, 0, 0, 0);
    const periodEnd = new Date(periodStart.getTime());
    periodEnd.setHours(23, 59, 59, 999);
    return { periodStart, periodEnd };
  }

  if (snapshotType === "WEEKLY") {
    const dayOfWeek = periodStart.getDay();
    const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    periodStart.setDate(periodStart.getDate() - diff);
    periodStart.setHours(0, 0, 0, 0);
    const periodEnd = new Date(periodStart.getTime());
    periodEnd.setDate(periodStart.getDate() + 6);
    periodEnd.setHours(23, 59, 59, 999);
    return { periodStart, periodEnd };
  }

  periodStart.setDate(1);
  periodStart.setHours(0, 0, 0, 0);
  const periodEnd = new Date(
    periodStart.getFullYear(),
    periodStart.getMonth() + 1,
    0,
    23,
    59,
    59,
    999,
  );
  return { periodStart, periodEnd };
}

async function takeSnapshot(snapshotType: "DAILY" | "WEEKLY" | "MONTHLY"): Promise<{
  companies: number;
  kpis: number;
  stored: number;
  skipped?: string;
}> {
  const now = new Date();
  if (snapshotType === "MONTHLY" && !isLastDayOfMonthInTz(now)) {
    return { companies: 0, kpis: 0, stored: 0, skipped: "not-last-day-of-month" };
  }
  let totalCompanies = 0;
  let totalKpis = 0;
  let totalStored = 0;

  const allCompanies = await db
    .select({ id: companies.id })
    .from(companies);

  for (const company of allCompanies) {
    const activeKpis = await db
      .select()
      .from(kpiDefinitions)
      .where(
        and(
          eq(kpiDefinitions.companyId, company.id),
          eq(kpiDefinitions.active, true),
          isNull(kpiDefinitions.branchId)
        )
      );

    if (activeKpis.length === 0) continue;

    totalCompanies++;
    totalKpis += activeKpis.length;

    const metrics: Record<string, number> = {};

    for (const kpi of activeKpis) {
      try {
        const value = await kpiCalculator.calculate(
          kpi.formula,
          company.id
        );
        metrics[kpi.id] = value;
      } catch (err) {
        console.warn(
          `[KPI_SNAPSHOT] Failed to calculate KPI ${kpi.id} (${kpi.name}):`,
          err
        );
      }
    }

    if (Object.keys(metrics).length > 0) {
      const { periodStart, periodEnd } = computeSnapshotPeriod(snapshotType, now);

      await db.insert(kpiSnapshotLogs).values({
        companyId: company.id,
        snapshotType,
        snapshotDate: now,
        metrics,
        periodStart,
        periodEnd,
      });

      totalStored++;
    }
  }

  return { companies: totalCompanies, kpis: totalKpis, stored: totalStored };
}

export const cronKpiSnapshotsDaily = inngest.createFunction(
  {
    id: "cron-kpi-snapshots-daily",
    triggers: [{ cron: "TZ=America/Mexico_City 0 23 * * *" }],
    retries: 2,
  },
  async ({ step }) => {
    return await step.run("take-daily-snapshot", () => takeSnapshot("DAILY"));
  }
);

export const cronKpiSnapshotsWeekly = inngest.createFunction(
  {
    id: "cron-kpi-snapshots-weekly",
    triggers: [{ cron: "TZ=America/Mexico_City 0 22 * * 0" }],
    retries: 2,
  },
  async ({ step }) => {
    return await step.run("take-weekly-snapshot", () => takeSnapshot("WEEKLY"));
  }
);

export const cronKpiSnapshotsMonthly = inngest.createFunction(
  {
    id: "cron-kpi-snapshots-monthly",
    triggers: [{ cron: "TZ=America/Mexico_City 0 21 28-31 * *" }],
    retries: 2,
  },
  async ({ step }) => {
    return await step.run("take-monthly-snapshot", () => takeSnapshot("MONTHLY"));
  }
);
