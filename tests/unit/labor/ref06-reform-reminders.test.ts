import { beforeEach, describe, expect, it } from "vitest";
import { executeLaborReformRemindersJob } from "@/lib/inngest/functions/cron-labor-reform-reminders";

describe("REF-06 — cron Inngest de recordatorios de reformas/política laboral", () => {
  let pendingEvents: Array<{
    id: string;
    companyId: string;
    userId: string;
    eventTitle: string;
    eventDate: string;
    selectionDeadline: string;
    compensatoryRestStatus: string;
  }>;
  let storedNotifications: Array<{ userId: string; title: string }>;
  let sentPayloads: Array<Record<string, unknown>>;

  const step = {
    run: async <T,>(_id: string, fn: () => Promise<T> | T): Promise<T> => fn(),
  };

  function buildFakeClient() {
    return {
      select: () => ({
        from: (table: unknown) => ({
          where: () => {
            const name = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
            if (String(name).includes("off_hours_events")) {
              return Promise.resolve(pendingEvents);
            }
            return {
              limit: async () =>
                storedNotifications.length > 0 ? [{ id: "notif-1" }] : [],
            };
          },
        }),
      }),
    };
  }

  beforeEach(() => {
    pendingEvents = [
      {
        id: "aaaaaaaa-1111-4111-8111-111111111111",
        companyId: "comp-1",
        userId: "emp-1",
        eventTitle: "Inventario Nocturno",
        eventDate: "2026-06-01",
        selectionDeadline: "2026-07-01",
        compensatoryRestStatus: "PENDING_SELECTION",
      },
    ];
    storedNotifications = [];
    sentPayloads = [];
  });

  it("envía recordatorio con reloj controlado y deduplica en la segunda corrida sin mensajes reales", async () => {
    const fakeSend = async (payload: Record<string, unknown>) => {
      sentPayloads.push(payload);
      storedNotifications.push({
        userId: String(payload.userId),
        title: String(payload.title),
      });
      return { success: true, channelsSent: ["IN_APP"] as const };
    };

    const first = await executeLaborReformRemindersJob({
      step,
      client: buildFakeClient() as never,
      sendNotification: fakeSend as never,
      now: new Date("2026-06-28T15:00:00Z"),
      windowDays: 5,
    });

    expect(first).toEqual({
      checkedDate: "2026-06-28",
      windowUntil: "2026-07-03",
      pendingSoonCount: 1,
      notifiedCount: 1,
      skippedDuplicateCount: 0,
    });
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0].metadata).toMatchObject({
      companyId: "comp-1",
      legalStatus: "POLICY",
    });

    // Segunda corrida el mismo día → deduplica (0 envíos nuevos)
    const second = await executeLaborReformRemindersJob({
      step,
      client: buildFakeClient() as never,
      sendNotification: fakeSend as never,
      now: new Date("2026-06-28T18:00:00Z"),
      windowDays: 5,
    });
    expect(second.notifiedCount).toBe(0);
    expect(second.skippedDuplicateCount).toBe(1);
    expect(sentPayloads).toHaveLength(1);
  });
});
