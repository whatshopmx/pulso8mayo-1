import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { NextRequest } from "next/server";
import type { NotificationPayload } from "@/lib/services/notification-dispatcher";

const state = vi.hoisted(() => ({ db: undefined as unknown, role: "OWNER", sent: [] as NotificationPayload[] }));
type Handler = (req: NextRequest, context: { auth: { tenantId: string; branchId: null; user: { id: string; role: string } } }) => Promise<Response>;
vi.mock("@/lib/db", () => ({ get db() { return state.db; } }));
vi.mock("@/lib/api/with-auth", () => ({ withTenantAuth: (handler: Handler) => (req: NextRequest) => handler(req, {
  auth: { tenantId: "00000000-0000-4000-8000-000000000001", branchId: null, user: { id: "reviewer", role: state.role } },
}) }));
vi.mock("@/lib/services/workflow-execution-service", () => ({
  WorkflowExecutionService: { recalculateProgress: async () => ({ completed: false }) },
}));
vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: { sendNotification: async (payload: NotificationPayload) => { state.sent.push(payload); } },
}));
import { PATCH } from "@/app/api/dashboard/ai-verifications/route";

const company = "00000000-0000-4000-8000-000000000001";
const branch = "00000000-0000-4000-8000-000000000002";
const otherCompany = "00000000-0000-4000-8000-000000000003";
const otherBranch = "00000000-0000-4000-8000-000000000004";
const step = "10000000-0000-4000-8000-000000000001";
const otherStep = "10000000-0000-4000-8000-000000000002";
let client: PGlite;
beforeAll(async () => {
  client = new PGlite();
  state.db = drizzle(client);
  await client.exec(`
    CREATE TABLE branches (id uuid PRIMARY KEY, company_id uuid);
    CREATE TABLE workflow_templates (id text PRIMARY KEY, name text);
    CREATE TABLE workflow_instances (id uuid PRIMARY KEY, branch_id uuid, assignee_id text, workflow_template_id text);
    CREATE TABLE workflow_instance_steps (id uuid PRIMARY KEY, instance_id uuid, ai_analysis jsonb,
      status text, completed_at timestamp, completed_by text);
    INSERT INTO branches VALUES ('${branch}', '${company}'), ('${otherBranch}', '${otherCompany}');
    INSERT INTO workflow_templates VALUES ('template', 'Rutina');
    INSERT INTO workflow_instances VALUES ('${step}', '${branch}', 'employee', 'template'),
      ('${otherStep}', '${otherBranch}', 'foreign-employee', 'template');
    INSERT INTO workflow_instance_steps (id,instance_id) VALUES ('${step}', '${step}'), ('${otherStep}', '${otherStep}');
  `);
});
beforeEach(async () => {
  state.role = "OWNER";
  state.sent = [];
  await client.exec(`UPDATE workflow_instance_steps SET status='PENDING', completed_at=NULL, completed_by=NULL,
    ai_analysis='{"passed":false,"requiresManualReview":true}'::jsonb`);
});
afterAll(async () => { await client?.close(); });
const request = (action: string, id = step) => new NextRequest("http://localhost/api/dashboard/ai-verifications", {
  method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ stepId: id, action, reason: "Verificación manual" }),
});

describe("dashboard AI review uses SQL persistence and the public completion boundary", () => {
  it("approves the scoped step and preserves reviewer identity", async () => {
    const response = await PATCH(request("APPROVE"));
    expect(response.status).toBe(200);
    const row = (await client.query<{ status: string; completed_by: string; ai_analysis: { requiresManualReview: boolean } }>(
      `SELECT status,completed_by,ai_analysis FROM workflow_instance_steps WHERE id='${step}'`)).rows[0];
    expect(row.status).toBe("COMPLETED");
    expect(row.completed_by).toBe("reviewer");
    expect(row.ai_analysis.requiresManualReview).toBe(false);
  });

  it("persists retake state and routes notification with the supported workflow-assignment event", async () => {
    const response = await PATCH(request("REQUEST_NEW_PHOTO"));
    expect(response.status).toBe(200);
    expect(state.sent).toHaveLength(1);
    expect(state.sent[0]).toMatchObject({ userId: "employee", eventType: "workflow_assignment" });
    const row = (await client.query<{ status: string; ai_analysis: { requiresManualReview: boolean; retakeReason: string } }>(
      `SELECT status,ai_analysis FROM workflow_instance_steps WHERE id='${step}'`)).rows[0];
    expect(row.status).toBe("PENDING");
    expect(row.ai_analysis.requiresManualReview).toBe(true);
    expect(row.ai_analysis.retakeReason).toBe("Verificación manual");
  });

  it("rejects a known foreign step and an employee reviewer without mutation", async () => {
    expect((await PATCH(request("APPROVE", otherStep))).status).toBe(404);
    state.role = "EMPLEADO";
    expect((await PATCH(request("APPROVE"))).status).toBe(403);
    const rows = await client.query<{ status: string }>("SELECT status FROM workflow_instance_steps");
    expect(rows.rows.every(row => row.status === "PENDING")).toBe(true);
  });
});
