import { inngest } from "@/lib/inngest/client";
import { db } from "@/lib/db";
import { whatsappMessages, whatsappSessions, users, notificationPreferences } from "@/lib/db/schema";
import { eq, and, desc } from "drizzle-orm";
import { messageRouter } from "@/lib/whatsapp/message-router";
import { tryHandleInventoryWhatsAppCommand } from "@/lib/whatsapp/inventory-approval-handler";
import { sessionManager } from "@/lib/whatsapp/session-manager";
import { whatsappClient } from "@/lib/whatsapp/client-factory";

/**
 * Durable WhatsApp message processing.
 *
 * The webhook (`app/api/whatsapp/webhook/route.ts`) acknowledges fast and emits
 * a `whatsapp/message.received` event with an idempotent event id
 * (`id = message.id`, 24h dedupe window). This function owns every side effect
 * (DB writes, opt-in/out preferences, WhatsApp replies, AI/evidence routing)
 * inside `step.run` boundaries so work survives crashes and retries.
 *
 * Idempotency: event-id dedupe in Inngest + a DB guard on `externalMessageId`
 * before any side effect runs.
 */

interface WhapiMediaObject {
  link?: string;
  caption?: string;
}

export interface WhapiMessage {
  id: string;
  from_me: boolean;
  type: string;
  chat_id: string;
  timestamp: number;
  source?: string;
  channel_id?: string;
  session_id?: string;
  text?: { body: string };
  caption?: string;
  from?: string;
  from_name?: string;
  media?: string;
  image?: WhapiMediaObject;
  document?: WhapiMediaObject;
  audio?: WhapiMediaObject;
  video?: WhapiMediaObject;
  voice?: WhapiMediaObject;
  location?: { latitude: number; longitude: number };
}

export interface NormalizedPayload {
  event: string;
  sessionId: string;
  from: string;
  to?: string;
  message: string;
  type: string;
  messageId: string;
  timestamp: Date;
  fromMe: boolean;
  mediaUrl?: string;
  location?: {
    latitude: number;
    longitude: number;
  };
}

export function normalizePayload(msg: WhapiMessage, explicitSessionId?: string): NormalizedPayload {
  const from = (msg.from || msg.chat_id || '').replace(/@.*$/, '');
  const sessionId = explicitSessionId || msg.session_id || msg.channel_id || '';
  const mediaUrl =
    msg.media ||
    msg.image?.link ||
    msg.document?.link ||
    msg.video?.link ||
    msg.audio?.link ||
    msg.voice?.link;
  const caption =
    msg.caption ||
    msg.image?.caption ||
    msg.document?.caption ||
    msg.video?.caption ||
    '';

  return {
    event: 'message',
    sessionId,
    from,
    to: undefined,
    message: msg.text?.body || caption,
    type: msg.type === 'text' ? 'text' : msg.type,
    messageId: msg.id,
    timestamp: new Date(msg.timestamp * 1000),
    fromMe: msg.from_me,
    mediaUrl,
    location: msg.location
      ? {
          latitude: msg.location.latitude,
          longitude: msg.location.longitude,
        }
      : undefined,
  };
}

const OPT_OUT_COMMANDS = ['stop', 'alto', 'parar', 'no notificar', 'opt-out', 'unsubscribe'];
const OPT_IN_COMMANDS = ['start', 'inicio', 'comenzar', 'activar', 'opt-in', 'subscribe'];

export const processWhatsAppMessageFn = inngest.createFunction(
  {
    id: "whatsapp-route-message",
    triggers: [{ event: "whatsapp/message.received" }],
    retries: 3,
    concurrency: 5,
  },
  async ({ event, step }) => {
    const { message, sessionId: eventSessionId } = event.data as {
      message: WhapiMessage;
      sessionId?: string;
    };
    const normalized = normalizePayload(message, eventSessionId);

    // Outbound messages are mirrored by WHAPI but never processed.
    if (normalized.fromMe) {
      return { skipped: true, reason: 'outbound' };
    }

    // Multi-tenant session resolution: prefer explicit sessionId, else resolve via sender's company
    if (!normalized.sessionId) {
      normalized.sessionId = await step.run("resolve-tenant-session", async () => {
        const sender = await db.query.users.findFirst({
          where: eq(users.phone, normalized.from),
          columns: { companyId: true },
        });
        if (sender?.companyId) {
          const [tenantSession] = await db
            .select({ sessionId: whatsappSessions.sessionId })
            .from(whatsappSessions)
            .where(eq(whatsappSessions.companyId, sender.companyId))
            .orderBy(desc(whatsappSessions.updatedAt))
            .limit(1);
          if (tenantSession?.sessionId) {
            return tenantSession.sessionId;
          }
        }
        return 'default';
      });
    }

    // Idempotency guard: if this inbound message was already recorded, treat
    // the redelivery as a no-op. Works even if Inngest event dedupe is missed.
    const existing = await step.run("check-already-processed", async () => {
      const rows = await db
        .select()
        .from(whatsappMessages)
        .where(eq(whatsappMessages.externalMessageId, normalized.messageId))
        .limit(1);
      return rows[0] ?? null;
    });

    if (existing) {
      return { skipped: true, reason: 'already-processed' };
    }

    await step.run("insert-message", async () => {
      await db.insert(whatsappMessages).values({
        sessionId: normalized.sessionId,
        direction: 'INBOUND',
        from: normalized.from,
        to: normalized.to || '',
        messageType: normalized.type,
        content: normalized.message,
        mediaUrl: normalized.mediaUrl,
        externalMessageId: normalized.messageId,
        processed: false,
      });
    });

    if (normalized.type === 'text') {
      const messageText = normalized.message.toLowerCase().trim();
      const isOptOut = OPT_OUT_COMMANDS.some((cmd) => messageText.includes(cmd));
      const isOptIn = OPT_IN_COMMANDS.some((cmd) => messageText.includes(cmd));

      if (isOptOut || isOptIn) {
        const session = await step.run("get-session", async () => {
          return sessionManager.getSession(normalized.sessionId);
        });

        let handled = false;
        if (session) {
          const user = await step.run("find-user", async () => {
            return db.query.users.findFirst({
              where: and(
                eq(users.phone, normalized.from),
                eq(users.companyId, session.companyId)
              ),
            });
          });

          if (user) {
            await step.run("set-preference", async () => {
              await db
                .insert(notificationPreferences)
                .values({
                  userId: user.id,
                  whatsappEnabled: isOptIn,
                })
                .onConflictDoUpdate({
                  target: notificationPreferences.userId,
                  set: {
                    whatsappEnabled: isOptIn,
                    updatedAt: new Date(),
                  },
                });
            });

            const confirmationMessage = isOptIn
              ? `✅ *Notificaciones Activadas*\n\nHas activado las notificaciones de WhatsApp.\n\nEscribe *ayuda* para ver los comandos disponibles.`
              : `🛑 *Notificaciones Desactivadas*\n\nHas desactivado las notificaciones de WhatsApp.\n\nPara reactivarlas, escribe *inicio*.`;

            await step.run("send-confirmation", async () => {
              await whatsappClient.sendMessage({
                sessionId: normalized.sessionId,
                to: normalized.from,
                message: confirmationMessage,
              });
            });
            handled = true;
          }
        }

        await step.run("mark-processed", async () => {
          await db
            .update(whatsappMessages)
            .set({ processed: true })
            .where(eq(whatsappMessages.externalMessageId, normalized.messageId));
        });

        return { handled, type: isOptOut ? 'opt-out' : 'opt-in' };
      }
    }

    // INV-REM-15: comandos operativos bidireccionales de inventario (APROBAR/RECHAZAR OC | MERMA)
    if (normalized.type === 'text' && normalized.message) {
      const invCmd = await step.run("handle-inventory-approval-command", async () => {
        return tryHandleInventoryWhatsAppCommand({
          from: normalized.from,
          text: normalized.message,
        });
      });

      if (invCmd.handled) {
        if (invCmd.reply) {
          await step.run("send-inventory-command-reply", async () => {
            await whatsappClient.sendMessage({
              sessionId: normalized.sessionId,
              to: normalized.from,
              message: invCmd.reply!,
            });
          });
        }
        await step.run("mark-inventory-command-processed", async () => {
          await db
            .update(whatsappMessages)
            .set({ processed: true })
            .where(eq(whatsappMessages.externalMessageId, normalized.messageId));
        });
        return { success: true, type: 'inventory-approval-command' };
      }
    }

    const result = await step.run("route-message", async () => {
      return messageRouter.routeMessage({
        sessionId: normalized.sessionId,
        from: normalized.from,
        message: normalized.message,
        messageType: normalized.type as
          | 'text'
          | 'image'
          | 'document'
          | 'audio'
          | 'video'
          | 'location',
        mediaUrl: normalized.mediaUrl,
        timestamp: normalized.timestamp,
        location: normalized.location,
      });
    });

    if (result.reply && !result.replySent) {
      await step.run("send-router-reply", async () => {
        await whatsappClient.sendMessage({
          sessionId: normalized.sessionId,
          to: normalized.from,
          message: result.reply!,
        });
      });
    }

    if (!result.success) {
      console.error('[WhatsApp] Message routing failed:', result.error);
      await step.run("record-error", async () => {
        await sessionManager.recordError(normalized.sessionId, result.error || 'Unknown error');
      });
    }

    await step.run("mark-processed", async () => {
      await db
        .update(whatsappMessages)
        .set({ processed: true })
        .where(eq(whatsappMessages.externalMessageId, normalized.messageId));
    });

    return { success: result.success };
  }
);
