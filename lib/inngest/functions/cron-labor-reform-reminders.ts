import { and, eq, lte } from "drizzle-orm";
import { inngest } from "../client";
import { db } from "@/lib/db";
import { notifications, offHoursEvents } from "@/lib/db/schema";
import { NotificationDispatcher } from "@/lib/services/notification-dispatcher";

/**
 * REF-06 — Recordatorios durables de vencimientos de política laboral (Inngest).
 *
 * Revisa eventos fuera de jornada (`off_hours_events`, política interna `POLICY`)
 * con descanso compensatorio en `PENDING_SELECTION` cuya fecha límite está dentro
 * de la ventana configurada (`windowDays`, por defecto 5 días). Deduplica por
 * `(userId, title)` donde el título incluye `event.id` y `selectionDeadline`.
 */

export interface ReformReminderStepRunner {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: <T>(id: string, fn: () => Promise<T> | T) => Promise<any>;
}

export interface LaborReformReminderDeps {
  step: ReformReminderStepRunner;
  client?: typeof db;
  sendNotification?: typeof NotificationDispatcher.sendNotification;
  now?: Date;
  windowDays?: number;
  companyId?: string;
}

export interface LaborReformReminderResult {
  checkedDate: string;
  windowUntil: string;
  pendingSoonCount: number;
  notifiedCount: number;
  skippedDuplicateCount: number;
  failedCount?: number;
}

function addDaysCivil(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export async function executeLaborReformRemindersJob({
  step,
  client = db,
  sendNotification = NotificationDispatcher.sendNotification.bind(NotificationDispatcher),
  now = new Date(),
  windowDays = 5,
  companyId,
}: LaborReformReminderDeps): Promise<LaborReformReminderResult> {
  const checkedDate = now.toISOString().slice(0, 10);
  const windowUntil = addDaysCivil(checkedDate, windowDays);

  const pendingSoon = await step.run("fetch-pending-off-hours-rest", () =>
    client
      .select()
      .from(offHoursEvents)
      .where(
        and(
          eq(offHoursEvents.compensatoryRestStatus, "PENDING_SELECTION"),
          lte(offHoursEvents.selectionDeadline, windowUntil),
          companyId ? eq(offHoursEvents.companyId, companyId) : undefined,
        ),
      ),
  );

  let notifiedCount = 0;
  let skippedDuplicateCount = 0;
  let failedCount = 0;

  for (const ev of pendingSoon) {
    const title = `Descanso compensatorio próximo a vencer (${ev.selectionDeadline}) [${ev.id.slice(0, 8)}]`;
    const outcome = await step.run(`remind-off-hours-${ev.id}`, async () => {
      try {
        const existing = await client
          .select({ id: notifications.id })
          .from(notifications)
          .where(and(eq(notifications.userId, ev.userId), eq(notifications.title, title)))
          .limit(1);
        if (existing.length > 0) return "DUPLICATE" as const;

        await sendNotification({
          userId: ev.userId,
          title,
          message:
            `Política interna de eventos fuera de jornada: selecciona tu día de descanso ` +
            `compensatorio por "${ev.eventTitle}" (${ev.eventDate}) antes del ${ev.selectionDeadline}.`,
          type: "warning",
          eventType: "shift_reminder",
          actionUrl: "/dashboard/labor/shifts",
          actionLabel: "Elegir descanso",
          metadata: {
            companyId: ev.companyId,
            eventId: ev.id,
            selectionDeadline: ev.selectionDeadline,
            legalStatus: "POLICY",
          },
        });
        return "SENT" as const;
      } catch {
        return "FAILED" as const;
      }
    });

    if (outcome === "SENT") notifiedCount++;
    else if (outcome === "FAILED") failedCount++;
    else skippedDuplicateCount++;
  }

  return {
    checkedDate,
    windowUntil,
    pendingSoonCount: pendingSoon.length,
    notifiedCount,
    skippedDuplicateCount,
    ...(failedCount > 0 ? { failedCount } : {}),
  };
}

export const cronLaborReformReminders = inngest.createFunction(
  {
    id: "cron-labor-reform-reminders",
    triggers: [{ cron: "TZ=America/Mexico_City 0 9 * * *" }],
    retries: 2,
  },
  async ({ step }) => executeLaborReformRemindersJob({ step }),
);
