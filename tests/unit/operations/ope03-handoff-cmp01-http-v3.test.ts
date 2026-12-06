/**
 * OPE-03.handoff & CMP-01 — Contratos HTTP V3 (`/api/operations/shift-handoffs`
 * y `/api/compliance/action-plans/[id]/lifecycle`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: {
    tenantId: "11111111-1111-4111-8111-111111111111",
    user: {
      id: "u-ger",
      role: "GERENTE",
      branchId: "22222222-2222-4222-8222-222222222222",
    },
  },
  createOrSyncShiftHandoff: vi.fn(),
  acceptShiftHandoff: vi.fn(),
  listShiftHandoffs: vi.fn(),
  closeCorrectivePlan: vi.fn(),
  reopenCorrectivePlan: vi.fn(),
  getCorrectivePlanHistory: vi.fn(),
}));

vi.mock("@/lib/api/with-auth", () => ({
  withTenantAuth:
    (
      handler: (
        req: NextRequest,
        ctx: { auth: typeof mocks.auth; params: Promise<{ id: string }> },
      ) => Promise<Response>,
    ) =>
    async (req: NextRequest, routeCtx?: { params?: Promise<{ id: string }> }) => {
      try {
        return await handler(req, {
          auth: mocks.auth,
          params: routeCtx?.params ?? Promise.resolve({ id: "plan-1" }),
        });
      } catch (err: unknown) {
        const e = err as { statusCode?: number; message?: string };
        return new Response(JSON.stringify({ error: e.message ?? "error" }), {
          status: e.statusCode ?? 500,
          headers: { "Content-Type": "application/json" },
        });
      }
    },
}));

vi.mock("@/lib/services/shift-handoff-service", () => ({
  createOrSyncShiftHandoff: mocks.createOrSyncShiftHandoff,
  acceptShiftHandoff: mocks.acceptShiftHandoff,
  listShiftHandoffs: mocks.listShiftHandoffs,
}));

vi.mock("@/lib/services/corrective-plan-service", () => ({
  closeCorrectivePlan: mocks.closeCorrectivePlan,
  reopenCorrectivePlan: mocks.reopenCorrectivePlan,
  getCorrectivePlanHistory: mocks.getCorrectivePlanHistory,
}));

import {
  GET as getHandoffs,
  PATCH as acceptHandoffRoute,
  POST as createHandoffRoute,
} from "@/app/api/operations/shift-handoffs/route";
import {
  GET as getPlanHistoryRoute,
  POST as planLifecycleRoute,
} from "@/app/api/compliance/action-plans/[id]/lifecycle/route";

const BRANCH_A = "22222222-2222-4222-8222-222222222222";
const BRANCH_B = "33333333-3333-4333-8333-333333333333";
const HANDOFF_1 = "44444444-4444-4444-8444-444444444444";
const EV_1 = "55555555-5555-4555-8555-555555555555";

describe("OPE-03.handoff — Contrato HTTP V3 (/api/operations/shift-handoffs)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-ger", role: "GERENTE", branchId: BRANCH_A };
    mocks.createOrSyncShiftHandoff.mockResolvedValue({ handoff: { id: HANDOFF_1 }, items: [] });
    mocks.acceptShiftHandoff.mockResolvedValue({ handoff: { id: HANDOFF_1, status: "ACCEPTED" }, alreadyAccepted: false });
    mocks.listShiftHandoffs.mockResolvedValue([{ id: HANDOFF_1 }]);
  });

  it("crea, acepta y lista entregas en sucursal propia y bloquea otra sucursal (403)", async () => {
    const postOk = await createHandoffRoute(
      new NextRequest("http://localhost/api/operations/shift-handoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          handoffKey: "b-a:2026-11-28:M->V",
          outgoingShift: "MATUTINO",
          incomingShift: "VESPERTINO",
          items: [{ itemKey: "p1", originType: "MAINTENANCE", ownerId: "u-sup", title: "Revisar freidora" }],
        }),
      }),
    );
    expect(postOk.status).toBe(200);

    const postOther = await createHandoffRoute(
      new NextRequest("http://localhost/api/operations/shift-handoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_B,
          handoffKey: "b-b:2026-11-28:M->V",
          outgoingShift: "MATUTINO",
          incomingShift: "VESPERTINO",
          items: [],
        }),
      }),
    );
    expect(postOther.status).toBe(403);

    const patchOk = await acceptHandoffRoute(
      new NextRequest("http://localhost/api/operations/shift-handoffs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handoffId: HANDOFF_1, branchId: BRANCH_A }),
      }),
    );
    expect(patchOk.status).toBe(200);

    const getOk = await getHandoffs(new NextRequest(`http://localhost/api/operations/shift-handoffs?branchId=${BRANCH_A}`));
    expect(getOk.status).toBe(200);
  });

  it("resuelve ownerId al usuario en sesión si el cliente lo omite y la UI prefija branchId sin FK inválido", async () => {
    const res = await createHandoffRoute(
      new NextRequest("http://localhost/api/operations/shift-handoffs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branchId: BRANCH_A,
          handoffKey: `${BRANCH_A}:2026-12-06:MATUTINO->VESPERTINO`,
          outgoingShift: "MATUTINO",
          incomingShift: "VESPERTINO",
          items: [{ itemKey: "manual-1", originType: "MANUAL", title: "Revisar cámara 2" }],
        }),
      }),
    );
    expect(res.status).toBe(200);
    expect(mocks.createOrSyncShiftHandoff).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            itemKey: "manual-1",
            ownerId: "u-ger",
          }),
        ],
      }),
    );

    const ui = fs.readFileSync(
      path.resolve(process.cwd(), "components/operations/shift-handoffs-panel.tsx"),
      "utf8",
    );
    expect(ui).toContain("${branchId}:${today}:");
    expect(ui).not.toContain('"shift-lead"');
    expect(ui).not.toContain("text-[10px]");
  });
});

describe("CMP-01 — Contrato HTTP V3 (/api/compliance/action-plans/[id]/lifecycle)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.auth.user = { id: "u-ger", role: "GERENTE", branchId: BRANCH_A };
    mocks.closeCorrectivePlan.mockResolvedValue({ plan: { id: "plan-1", status: "COMPLETED" }, event: { eventType: "CLOSED" } });
    mocks.reopenCorrectivePlan.mockResolvedValue({ plan: { id: "plan-1", status: "IN_PROGRESS" }, event: { eventType: "REOPENED" } });
    mocks.getCorrectivePlanHistory.mockResolvedValue({ plan: { id: "plan-1" }, events: [] });
  });

  it("permite cerrar con evidencia, reabrir con motivo y bloquea EMPLEADO (403)", async () => {
    const closeOk = await planLifecycleRoute(
      new NextRequest("http://localhost/api/compliance/action-plans/plan-1/lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CLOSE",
          actionSummary: "Capacitación completada y bitácora firmada",
          evidenceId: EV_1,
        }),
      }),
    );
    expect(closeOk.status).toBe(200);

    const reopenOk = await planLifecycleRoute(
      new NextRequest("http://localhost/api/compliance/action-plans/plan-1/lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "REOPEN",
          reason: "Reincidencia detectada en auditoría de seguimiento",
        }),
      }),
    );
    expect(reopenOk.status).toBe(200);

    const getOk = await getPlanHistoryRoute(
      new NextRequest("http://localhost/api/compliance/action-plans/plan-1/lifecycle"),
    );
    expect(getOk.status).toBe(200);

    mocks.auth.user = { id: "u-emp", role: "EMPLEADO", branchId: BRANCH_A };
    const empDenied = await planLifecycleRoute(
      new NextRequest("http://localhost/api/compliance/action-plans/plan-1/lifecycle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "REOPEN", reason: "Motivo suficientemente largo" }),
      }),
    );
    expect(empDenied.status).toBe(403);
  });
});
