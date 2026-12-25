import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requirePermissionApiMock = vi.fn();
const state = vi.hoisted(() => ({
  users: [] as Array<{ id: string }>,
  simulations: [] as Record<string, unknown>[],
  auditLogs: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: (...args: unknown[]) => requirePermissionApiMock(...args),
}));

vi.mock("@/lib/db", () => ({
  db: {
    async transaction(callback: (tx: unknown) => Promise<unknown>) {
      return callback(this);
    },
    execute: async () => undefined,
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const name = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
          if (String(name).includes("severance_simulations")) {
            return Object.assign(Promise.resolve(state.simulations), {
              limit: async () => state.simulations.slice(0, 1),
              orderBy: async () => state.simulations,
            });
          }
          return { limit: async () => state.users };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        const name = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
        if (String(name).includes("config_change_logs")) {
          state.auditLogs.push(vals);
          return Promise.resolve();
        }
        const saved = { id: "33333333-3333-4333-8333-333333333333", ...vals };
        state.simulations.push(saved);
        return { returning: async () => [saved] };
      },
    }),
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            state.simulations[0] = { ...state.simulations[0], ...patch };
            return [state.simulations[0]];
          },
        }),
      }),
    }),
  },
}));

import { GET, POST, PATCH } from "@/app/api/labor/severance/route";

const SIM_ID = "33333333-3333-4333-8333-333333333333";

describe("REF-04 / REF-05 — finiquito auditable, prima IA separada y vínculo idempotente a baja", () => {
  it("denies a manager without an assigned branch before listing another employee", async()=>{
    requirePermissionApiMock.mockResolvedValue({ctx:{userId:"manager",userRole:"GERENTE",userCompanyId:"comp-1"}});
    const response=await GET(new NextRequest("http://localhost/api/labor/severance?userId=emp-1"));
    expect(response.status).toBe(403);expect(state.simulations).toHaveLength(0);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    state.users = [{ id: "emp-1" }];
    state.simulations = [];
    state.auditLogs = [];
    requirePermissionApiMock.mockResolvedValue({
      ctx: {
        userId: "admin-1",
        userRole: "ADMIN",
        userCompanyId: "comp-1",
        userBranchId: null,
      },
    });
  });

  it("separa prima IA del importe legal exigible cuando aiPremiumPolicyEnabled=false", async () => {
    const res = await POST(
      new NextRequest("http://localhost:3000/api/labor/severance", {
        method: "POST",
        body: JSON.stringify({
          userId: "emp-1",
          effectiveDate: "2026-06-15",
          wageZone: "GENERAL",
          dailyIntegratedSalaryMXN: 500,
          tenureYears: 2,
          isAiReplacement: true,
          aiPremiumPolicyEnabled: false,
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.aiPremiumCents).toBeGreaterThan(0);
    expect(body.data.aiPremiumPolicyEnabled).toBe(false);
    // La prima IA NO infla el importe exigible
    expect(body.data.authorizedAmountCents).toBe(body.data.legalTotalCents);
    expect(body.data.aiPremiumLegalStatus).toBe("PENDING_INITIATIVE");
  });

  it("permite autorizar y vincular a la baja de forma idempotente; rechaza 409 si no está autorizado", async () => {
    await POST(
      new NextRequest("http://localhost:3000/api/labor/severance", {
        method: "POST",
        body: JSON.stringify({
          userId: "emp-1",
          effectiveDate: "2026-06-15",
          wageZone: "GENERAL",
          dailyIntegratedSalaryMXN: 500,
          tenureYears: 2,
          isAiReplacement: false,
        }),
      }),
    );

    // Intentar vincular antes de autorizar → 409
    const linkEarly = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/severance", {
        method: "PATCH",
        body: JSON.stringify({
          action: "LINK_TERMINATION",
          simulationId: SIM_ID,
          userId: "emp-1",
        }),
      }),
    );
    expect(linkEarly.status).toBe(409);

    // Autorizar
    const authRes = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/severance", {
        method: "PATCH",
        body: JSON.stringify({ action: "AUTHORIZE", simulationId: SIM_ID }),
      }),
    );
    expect(authRes.status).toBe(200);
    expect((await authRes.json()).data.status).toBe("AUTHORIZED");

    // Vincular a baja (1ra vez)
    const link1 = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/severance", {
        method: "PATCH",
        body: JSON.stringify({
          action: "LINK_TERMINATION",
          simulationId: SIM_ID,
          userId: "emp-1",
        }),
      }),
    );
    expect(link1.status).toBe(200);
    expect((await link1.json()).data.status).toBe("LINKED_TO_TERMINATION");
    const auditsAfterFirstLink = state.auditLogs.length;

    // Repetir vínculo (idempotencia) → 200 sin duplicar auditoría
    const link2 = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/severance", {
        method: "PATCH",
        body: JSON.stringify({
          action: "LINK_TERMINATION",
          simulationId: SIM_ID,
          userId: "emp-1",
        }),
      }),
    );
    expect(link2.status).toBe(200);
    expect(state.auditLogs.length).toBe(auditsAfterFirstLink);
  });
});
