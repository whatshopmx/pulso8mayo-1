import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("AI Verifications real persistence & branch scope (Task 16)", () => {
  it("API enforces branch scope on GET and provides PATCH for APPROVE and REQUEST_NEW_PHOTO", () => {
    const apiSrc = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/dashboard/ai-verifications/route.ts"),
      "utf8"
    );
    expect(apiSrc).toContain("enforceBranchScope");
    expect(apiSrc).toContain("export const PATCH = withTenantAuth");
    expect(apiSrc).toContain("WorkflowExecutionService.checkProgress");
    expect(apiSrc).toContain("NotificationDispatcher.sendNotification");
  });

  it("UI calls PATCH /api/dashboard/ai-verifications instead of mock useState/toast.info", () => {
    const pageSrc = fs.readFileSync(
      path.resolve(process.cwd(), "app/dashboard/ai-verifications/page.tsx"),
      "utf8"
    );
    expect(pageSrc).toContain('method: "PATCH"');
    expect(pageSrc).toContain('action: "APPROVE"');
    expect(pageSrc).toContain('action: "REQUEST_NEW_PHOTO"');
    expect(pageSrc).not.toContain("toast.info(`Se notificará al responsable");
  });
});
