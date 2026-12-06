import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requirePermissionApiMock = vi.fn();
const state = vi.hoisted(() => ({
  users: [] as Array<{ id: string }>,
  events: [] as Record<string, unknown>[],
  auditLogs: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: (...args: unknown[]) => requirePermissionApiMock(...args),
}));

vi.mock("@/lib/db", () => ({
  db: {
    select: () => ({
      from: (table: unknown) => ({
        where: () => {
          const tableName = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
          if (String(tableName).includes("off_hours_events")) {
            return Object.assign(Promise.resolve(state.events), {
              limit: async () => state.events.slice(0, 1),
              orderBy: async () => state.events,
            });
          }
          return {
            limit: async () => state.users,
          };
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (vals: Record<string, unknown>) => {
        const tableName = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
        if (String(tableName).includes("config_change_logs")) {
          state.auditLogs.push(vals);
          return Promise.resolve();
        }
        const saved = { id: "11111111-1111-4111-8111-111111111111", ...vals };
        state.events.push(saved);
        return { returning: async () => [saved] };
      },
    }),
    update: () => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            state.events[0] = { ...state.events[0], ...patch };
            return [state.events[0]];
          },
        }),
      }),
    }),
  },
}));

import { GET, POST, PATCH } from "@/app/api/labor/off-hours-events/route";

const BRANCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EVENT_ID = "11111111-1111-4111-8111-111111111111";

describe("REF-02 — eventos fuera de jornada como política de empresa", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.users = [{ id: "emp-1" }];
    state.events = [];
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

  it("POST crea evento declarado como POLICY y PATCH selecciona descanso válido dentro de 30 días", async () => {
    const createRes = await POST(
      new NextRequest("http://localhost:3000/api/labor/off-hours-events", {
        method: "POST",
        body: JSON.stringify({
          branchId: BRANCH_A,
          userId: "emp-1",
          eventTitle: "Inventario Mensual",
          eventDate: "2026-06-01",
          hoursSpent: 4,
          isRestDayEvent: true,
          justificationByEmployer: "Cierre de inventario general",
        }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.data.legalStatus).toBe("POLICY");
    expect(created.data.selectionDeadline).toBe("2026-07-01");

    // Fecha válida (+10 días)
    const selectRes = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/off-hours-events", {
        method: "PATCH",
        body: JSON.stringify({ eventId: EVENT_ID, chosenDate: "2026-06-11" }),
      }),
    );
    expect(selectRes.status).toBe(200);
    const updated = await selectRes.json();
    expect(updated.data.compensatoryRestStatus).toBe("SCHEDULED");
    expect(updated.data.compensatoryRestChosenDate).toBe("2026-06-11");
    expect(state.auditLogs).toHaveLength(2);
  });

  it("PATCH rechaza (400) una fecha anterior al evento o posterior a 30 días", async () => {
    state.events = [
      {
        id: EVENT_ID,
        companyId: "comp-1",
        eventDate: "2026-06-01",
        selectionDeadline: "2026-07-01",
        compensatoryRestStatus: "PENDING_SELECTION",
      },
    ];

    const beforeRes = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/off-hours-events", {
        method: "PATCH",
        body: JSON.stringify({ eventId: EVENT_ID, chosenDate: "2026-05-30" }),
      }),
    );
    expect(beforeRes.status).toBe(400);

    const lateRes = await PATCH(
      new NextRequest("http://localhost:3000/api/labor/off-hours-events", {
        method: "PATCH",
        body: JSON.stringify({ eventId: EVENT_ID, chosenDate: "2026-07-15" }),
      }),
    );
    expect(lateRes.status).toBe(400);
  });

  it("GET devuelve política explícita y lista eventos del tenant", async () => {
    state.events = [
      {
        id: EVENT_ID,
        companyId: "comp-1",
        eventDate: "2026-06-01",
        selectionDeadline: "2026-07-01",
        compensatoryRestStatus: "PENDING_SELECTION",
        legalStatus: "POLICY",
      },
    ];
    const res = await GET(new NextRequest("http://localhost:3000/api/labor/off-hours-events"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.legalStatus).toBe("POLICY");
    expect(body.data.items).toHaveLength(1);
  });
});
