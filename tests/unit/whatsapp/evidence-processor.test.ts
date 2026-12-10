import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIAnalysisResult } from "@/lib/types/ai-verification";
import type { ConversationState } from "@/lib/whatsapp/workflow-state-manager";

const state = vi.hoisted(() => ({
  analysis: { passed: true, confidence: 0.97, reason: "Foto conforme", detectedObjects: ["foto"], provider: "test" } as AIAnalysisResult,
  aiError: false,
  autoApprove: true,
  saved: null as Record<string, unknown> | null,
}));
vi.mock("@/lib/services/ai-service", () => ({ AIService: { performVerification: async () => {
  if (state.aiError) throw new Error("Provider unavailable");
  return state.analysis;
} } }));
vi.mock("@/lib/services/workflow-execution-service", () => ({
  WorkflowExecutionService: { recalculateProgress: async () => ({ completed: false }) },
}));
vi.mock("@/lib/whatsapp/client-factory", () => ({ whatsappClient: {} }));
vi.mock("@/lib/r2-client", () => ({ r2Client: {
  isConfigured: () => true,
  uploadFile: async (_bytes: Buffer, key: string) => key,
} }));
vi.mock("@/lib/storage/r2-client", () => ({ generatePresignedUrl: async () => "https://example.invalid/evidence.jpg" }));
vi.mock("@/lib/db", () => ({ db: {
  select: () => ({ from: () => ({ leftJoin: () => ({ where: () => ({ limit: async () => [{
    companyId: "00000000-0000-4000-8000-000000000001", branchId: "00000000-0000-4000-8000-000000000002",
  }] }) }) }) }),
  query: {
    workflowInstances: { findFirst: async () => ({ workflowTemplateId: "template" }) },
    workflowTemplates: { findFirst: async () => ({ steps: [{ id: "photo", expectedEvidence: "foto", config: {
      verificationRule: { autoApprove: state.autoApprove },
    } }] }) },
  },
  update: () => ({ set: (row: Record<string, unknown>) => ({ where: async () => { state.saved = row; } }) }),
} }));
import { EvidenceProcessor } from "@/lib/whatsapp/evidence-processor";

const conversation = {
  workflowInstanceId: "00000000-0000-4000-8000-000000000003", currentStepId: "photo", userId: "employee",
} as ConversationState;
beforeEach(() => {
  state.analysis = { passed: true, confidence: 0.97, reason: "Foto conforme", detectedObjects: ["foto"], provider: "test" };
  state.aiError = false;
  state.autoApprove = true;
  state.saved = null;
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("WhatsApp evidence consumes the real verification verdict contract", () => {
  it("completes accepted evidence with normalized confidence and reason", async () => {
    const result = await new EvidenceProcessor().processEvidence("synthetic-phone", conversation, "https://example.invalid/photo");
    expect(result.success).toBe(true);
    expect(result.score).toBe(0.97);
    expect(state.saved?.status).toBe("COMPLETED");
    expect(state.saved?.aiAnalysis).toMatchObject({ passed: true, confidence: 0.97, reason: "Foto conforme", detectedObjects: ["foto"] });
    expect(state.saved?.completedAt).toBeInstanceOf(Date);
  });

  it("keeps low-confidence evidence pending even when the provider's raw passed is true", async () => {
    state.analysis = { ...state.analysis, confidence: 0.2 };
    const result = await new EvidenceProcessor().processEvidence("synthetic-phone", conversation, "https://example.invalid/photo");
    expect(result.success).toBe(true);
    expect(result.score).toBe(0.2);
    expect(result.verificationMessage).toContain("Pendiente de revisión");
    expect(state.saved?.status).toBe("PENDING");
    expect(state.saved?.completedAt).toBeNull();
    expect(state.saved?.aiAnalysis).toMatchObject({ passed: false, confidence: 0.2 });
  });

  it("keeps provider failures pending for manual review", async () => {
    state.aiError = true;
    const result = await new EvidenceProcessor().processEvidence("synthetic-phone", conversation, "https://example.invalid/photo");
    expect(result.success).toBe(true);
    expect(state.saved?.status).toBe("PENDING");
    expect(state.saved?.aiAnalysis).toMatchObject({ passed: false, confidence: 0 });
  });

  it("does not complete high-confidence evidence when the template requires manual review", async () => {
    state.autoApprove = false;
    const result = await new EvidenceProcessor().processEvidence("synthetic-phone", conversation, "https://example.invalid/photo");
    expect(result.success).toBe(true);
    expect(result.score).toBe(0.97);
    expect(state.saved?.status).toBe("PENDING");
    expect(state.saved?.completedAt).toBeNull();
    expect(state.saved?.aiAnalysis).toMatchObject({ requiresManualReview: true });
    expect(result.verificationMessage).toContain("Pendiente de revisión");
  });
});
