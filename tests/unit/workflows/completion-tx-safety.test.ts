import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { WorkflowActionRunner } from "@/lib/services/workflow-action-runner";
import { NotificationDispatcher } from "@/lib/services/notification-dispatcher";

vi.mock("@/lib/db", () => ({
  db: {
    query: {
      workflowInstances: { findFirst: vi.fn() },
      workflowTemplates: { findFirst: vi.fn() },
      workflowInstanceSteps: { findMany: vi.fn() },
      incidents: { findMany: vi.fn() },
      users: { findFirst: vi.fn(), findMany: vi.fn() },
      branches: { findFirst: vi.fn() },
    },
  },
}));

vi.mock("@/lib/services/notification-dispatcher", () => ({
  NotificationDispatcher: { sendNotification: vi.fn() },
}));

describe("P0-2 — WorkflowActionRunner SAVEPOINT (25P02) y diferimiento post-commit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(db.query.workflowInstances.findFirst).mockResolvedValue({
      id: "inst-1",
      workflowTemplateId: "tpl-1",
      branchId: "branch-1",
      assigneeId: "user-1",
      data: { companyId: "comp-1" },
    } as never);
    vi.mocked(db.query.workflowInstanceSteps.findMany).mockResolvedValue([] as never);
    vi.mocked(db.query.incidents.findMany).mockResolvedValue([] as never);
    vi.mocked(db.query.users.findMany).mockResolvedValue([{ id: "mgr-1", role: "GERENTE" }] as never);
  });

  it("envuelve UPDATE_INVENTORY en SAVEPOINT y hace ROLLBACK TO SAVEPOINT ante fallo", async () => {
    vi.mocked(db.query.workflowTemplates.findFirst).mockResolvedValue({
      id: "tpl-1",
      name: "Recepción",
      completionActions: [{ type: "UPDATE_INVENTORY" }],
    } as never);

    const executedSql: string[] = [];
    const fakeTx = {
      execute: vi.fn(async (query: { queryChunks?: Array<{ value?: string[] }> }) => {
        const text = query?.queryChunks?.map((c) => c?.value?.join("") ?? "").join("") ?? String(query);
        executedSql.push(text.trim());
        return [];
      }),
    };

    const spy = vi
      .spyOn(WorkflowActionRunner as unknown as { handleUpdateInventory: () => Promise<void> }, "handleUpdateInventory")
      .mockRejectedValueOnce(new Error("simulated SQL failure"));

    await WorkflowActionRunner.runCompletionActions("inst-1", "user-1", fakeTx as never);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(executedSql).toEqual([
      "SAVEPOINT workflow_action_0",
      "ROLLBACK TO SAVEPOINT workflow_action_0",
      "RELEASE SAVEPOINT workflow_action_0",
    ]);

    spy.mockRestore();
  });

  it("difiere SEND_NOTIFICATION cuando corre dentro de tx y sólo la envía en el callback post-commit", async () => {
    vi.mocked(db.query.workflowTemplates.findFirst).mockResolvedValue({
      id: "tpl-1",
      name: "Cierre",
      completionActions: [{ type: "SEND_NOTIFICATION", target: "GERENTE", message: "Listo" }],
    } as never);

    const fakeTx = { execute: vi.fn().mockResolvedValue([]) };
    const notifSpy = vi
      .spyOn(WorkflowActionRunner as unknown as { handleSendNotification: () => Promise<void> }, "handleSendNotification")
      .mockResolvedValue(undefined);

    const postCommit = await WorkflowActionRunner.runCompletionActions("inst-1", "user-1", fakeTx as never);

    // Antes del commit no se ejecutó ninguna notificación
    expect(notifSpy).not.toHaveBeenCalled();
    expect(typeof postCommit).toBe("function");

    // Al ejecutar post-commit (tras commit exitoso), se dispara la notificación
    await (postCommit as () => Promise<void>)();
    expect(notifSpy).toHaveBeenCalledTimes(1);
    expect(NotificationDispatcher.sendNotification).not.toHaveBeenCalled();

    notifSpy.mockRestore();
  });
});
