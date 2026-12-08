import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("WhatsApp EvidenceProcessor server-side verification & completion (Task 14)", () => {
  it("uses VerificationEngine directly, never calls /api/ai/verify over HTTP, never auto-approves on error, and calls WorkflowExecutionService.checkProgress", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/whatsapp/evidence-processor.ts"),
      "utf8"
    );
    expect(src).toContain("VerificationEngine.evaluate(");
    expect(src).not.toContain("/api/ai/verify");
    expect(src).not.toContain("confidence: 0.7");
    expect(src).toContain("passed: false");
    expect(src).toContain("WorkflowExecutionService.checkProgress(");
  });
});
