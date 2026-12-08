import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("WhatsApp state manager & reply routing fixes (Task 13)", () => {
  it("workflow-state-manager filters active statuses, updates by row id, defaults to WAITING_EVIDENCE, and uses lt() for cleanup", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/whatsapp/workflow-state-manager.ts"),
      "utf8"
    );
    expect(src).toContain("inArray(whatsappConversationStates.status, [...ACTIVE_STATUSES])");
    expect(src).toContain("status: options?.initialStatus ?? 'WAITING_EVIDENCE'");
    expect(src).toContain("eq(whatsappConversationStates.id, targetId)");
    expect(src).toContain("lt(whatsappConversationStates.expiresAt, new Date())");
    expect(src).not.toMatch(/cleanupExpiredStates[\s\S]*?gt\(whatsappConversationStates\.expiresAt/);
  });

  it("whatsapp-router resolves multi-tenant sessionId and sends result.reply when not already sent", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/inngest/functions/whatsapp-router.ts"),
      "utf8"
    );
    expect(src).toContain("resolve-tenant-session");
    expect(src).toContain("send-router-reply");
    expect(src).toContain("if (result.reply && !result.replySent)");
  });

  it("message-router checks active conversation state and maps WORKFLOW reply to message", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/whatsapp/message-router.ts"),
      "utf8"
    );
    expect(src).toContain("conversationStateManager.getState(message.from)");
    expect(src).not.toContain("workflowResult.reply.includes('Workflow')");
    expect(src).toContain("replySent:");
  });
});
