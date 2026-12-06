import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requirePermissionApiMock = vi.fn();
const state = vi.hoisted(() => ({
  users: [] as Array<{ id: string; branchId: string | null }>,
  leaveTypes: [] as Array<{ id: string; name: string }>,
  existingRequests: [] as Array<{ totalDays: number }>,
  insertedRequests: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/rbac/abac", () => ({
  requirePermissionApi: (...args: unknown[]) => requirePermissionApiMock(...args),
}));

vi.mock("@/lib/db", () => ({
  db: {
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const tx = {
        execute: async () => undefined,
        select: () => ({
          from: (table: unknown) => ({
            where: () => {
              const name = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
              if (String(name).includes("leave_types")) {
                return Promise.resolve(state.leaveTypes);
              }
              if (String(name).includes("leave_requests")) {
                return Promise.resolve(state.existingRequests);
              }
              return { limit: async () => state.users };
            },
          }),
        }),
        insert: (table: unknown) => ({
          values: (vals: Record<string, unknown>) => {
            const name = (table as { [key: symbol]: string })?.[Symbol.for("drizzle:Name")] ?? "";
            if (String(name).includes("leave_types")) {
              const row = { id: "lt-mental-1", ...vals };
              state.leaveTypes.push(row as { id: string; name: string });
              return { returning: async () => [row] };
            }
            const row = { id: "lr-1", ...vals };
            state.insertedRequests.push(row);
            return { returning: async () => [row] };
          },
        }),
      };
      return fn(tx);
    },
  },
}));

import { POST } from "@/app/api/labor/mental-health-leave/route";

describe("REF-03 — solicitudes de salud mental integradas en leave_requests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.users = [{ id: "emp-1", branchId: "b-1" }];
    state.leaveTypes = [{ id: "lt-mental-1", name: "Licencia de Salud Mental (Política)" }];
    state.existingRequests = [];
    state.insertedRequests = [];
    requirePermissionApiMock.mockResolvedValue({
      ctx: {
        userId: "emp-1",
        userRole: "EMPLEADO",
        userCompanyId: "comp-1",
        userBranchId: "b-1",
      },
    });
  });

  it("crea solicitud PENDING en leave_requests con razón protegida y estatus PENDING_INITIATIVE", async () => {
    const res = await POST(
      new NextRequest("http://localhost:3000/api/labor/mental-health-leave", {
        method: "POST",
        body: JSON.stringify({
          startDate: "2026-06-10",
          daysRequested: 3,
          hasMedicalCertificate: true,
        }),
      }),
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.data.legalStatus).toBe("PENDING_INITIATIVE");
    expect(body.data.privacyShielded).toBe(true);
    expect(body.data.remainingDaysAfterRequest).toBe(4);
    expect(state.insertedRequests).toHaveLength(1);
    expect(state.insertedRequests[0].status).toBe("PENDING");
    expect(String(state.insertedRequests[0].reason)).toContain("diagnóstico protegido");
  });

  it("rechaza con 409 cuando la solicitud excede los 7 días anuales disponibles", async () => {
    state.existingRequests = [{ totalDays: 5 }];
    const res = await POST(
      new NextRequest("http://localhost:3000/api/labor/mental-health-leave", {
        method: "POST",
        body: JSON.stringify({
          startDate: "2026-08-01",
          daysRequested: 3,
          hasMedicalCertificate: false,
        }),
      }),
    );
    expect(res.status).toBe(409);
    expect(state.insertedRequests).toHaveLength(0);
  });

  it("rechaza con 403 cuando un EMPLEADO intenta solicitar para otro usuario", async () => {
    const res = await POST(
      new NextRequest("http://localhost:3000/api/labor/mental-health-leave", {
        method: "POST",
        body: JSON.stringify({
          userId: "emp-other",
          startDate: "2026-06-10",
          daysRequested: 2,
          hasMedicalCertificate: false,
        }),
      }),
    );
    expect(res.status).toBe(403);
    expect(state.insertedRequests).toHaveLength(0);
  });
});
