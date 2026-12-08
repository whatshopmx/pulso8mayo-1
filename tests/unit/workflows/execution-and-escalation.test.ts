import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

describe("Workflow engine, reminders & incident escalation fixes (Task 17)", () => {
  it("workflow-execution-service preserves startedAt, closes FAILED steps, and does not seed metadata into value", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/services/workflow-execution-service.ts"),
      "utf8"
    );
    expect(src).toContain("startedAt: instancia.startedAt ?? new Date()");
    expect(src).toContain("s.status === 'FAILED'");
    expect(src).not.toContain("JSON.stringify(step.metadata)");
  });

  it("workflows/execute ensures Receiving v3 template before DB template lookup", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "app/api/workflows/execute/route.ts"),
      "utf8"
    );
    const ensureIdx = src.indexOf("ensureReceivingV3Template(actor.companyId)");
    const lookupIdx = src.indexOf("const [plantilla] = await db");
    expect(ensureIdx).toBeGreaterThan(-1);
    expect(ensureIdx).toBeLessThan(lookupIdx);
  });

  it("cron-workflow-reminders runs every 5 minutes and includes IN_PROGRESS assignments", () => {
    const cronSrc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/inngest/functions/cron-workflow-reminders.ts"),
      "utf8"
    );
    expect(cronSrc).toContain('cron: "*/5 * * * *"');

    const remSrc = fs.readFileSync(
      path.resolve(process.cwd(), "lib/cron/workflow-reminders.ts"),
      "utf8"
    );
    expect(remSrc).toContain("inArray(workflowAssignments.status, ['PENDING', 'IN_PROGRESS'])");
  });

  it("incident-escalation escalates to OWNER even without supervisor and formats branch name instead of raw UUID", () => {
    const src = fs.readFileSync(
      path.resolve(process.cwd(), "lib/inngest/functions/incident-escalation.ts"),
      "utf8"
    );
    expect(src).toContain('eq(users.role, "OWNER")');
    expect(src).toContain("branchDisplayName");
    expect(src).not.toContain("Sucursal: ${incident.branchId}");
  });
});
