import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ApiError } from "@/lib/api/error";
import { SmartLinkService } from "@/lib/services/smart-link-service";
import {
  WorkflowExecutionService,
  WorkflowStepContractError,
} from "@/lib/services/workflow-execution-service";
import { PATCH } from "@/app/api/smart-links/execution/[token]/step/[stepId]/route";
import { POST } from "@/app/api/workflows/public/[token]/step/route";

vi.mock("@/lib/services/smart-link-service", () => ({
  SmartLinkService: { validateSmartLink: vi.fn() },
}));

vi.mock("@/lib/services/workflow-execution-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/services/workflow-execution-service")>();
  return {
    ...actual,
    WorkflowExecutionService: {
      updateStep: vi.fn(),
      getExecution: vi.fn(),
    },
  };
});

vi.mock("@/lib/websocket/workflow-handlers", () => ({
  emitWorkflowEvent: vi.fn(),
}));

describe("P1-3 — Smart Link step routes return proper 422/4xx instead of 500 on contract & API errors", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(SmartLinkService.validateSmartLink).mockResolvedValue({
      link: { instanceId: "inst-1", sessionId: "sess-1" },
      instance: { id: "inst-1" },
    } as never);
  });

  it("PATCH /api/smart-links/execution/[token]/step/[stepId] maps WorkflowStepContractError to 422", async () => {
    vi.mocked(WorkflowExecutionService.updateStep).mockRejectedValueOnce(
      new WorkflowStepContractError("EVIDENCE_REQUIRED", "Se requiere evidencia fotográfica"),
    );

    const req = new Request("http://localhost/api/smart-links/execution/tok-123/step/s1", {
      method: "PATCH",
      body: JSON.stringify({ status: "COMPLETED" }),
    });

    const res = await PATCH(req, {
      params: Promise.resolve({ token: "tok-123", stepId: "s1" }),
    });

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("EVIDENCE_REQUIRED");
  });

  it("PATCH /api/smart-links/execution/[token]/step/[stepId] maps ApiError to its statusCode and accepts IN_PROGRESS", async () => {
    vi.mocked(WorkflowExecutionService.updateStep).mockRejectedValueOnce(
      ApiError.forbidden("Enlace revocado"),
    );

    const req = new Request("http://localhost/api/smart-links/execution/tok-123/step/s1", {
      method: "PATCH",
      body: JSON.stringify({ status: "IN_PROGRESS" }),
    });

    const res = await PATCH(req, {
      params: Promise.resolve({ token: "tok-123", stepId: "s1" }),
    });

    expect(res.status).toBe(403);
  });

  it("POST /api/workflows/public/[token]/step maps WorkflowStepContractError to 422", async () => {
    vi.mocked(WorkflowExecutionService.updateStep).mockRejectedValueOnce(
      new WorkflowStepContractError("VALUE_REQUIRED", "Captura un valor"),
    );

    const req = new NextRequest("http://localhost/api/workflows/public/tok-123/step", {
      method: "POST",
      body: JSON.stringify({ stepId: "s1", status: "COMPLETED" }),
    });

    const res = await POST(req, {
      params: Promise.resolve({ token: "tok-123" }),
    });

    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("VALUE_REQUIRED");
  });
});
