import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requirePermissionApiMock = vi.fn();
const state = vi.hoisted(() => ({
  branches: [] as Array<{ id: string; companyId: string; name: string }>,
  readiness: [] as Array<{
    companyId: string;
    branchId: string;
    status: string;
    registrySystemName: string | null;
    signedAgreementUrl: string | null;
    notes: string | null;
    updatedAt: Date;
  }>,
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
          if (String(tableName).includes("electronic_registry")) {
            return Object.assign(Promise.resolve(state.readiness), {
              limit: async () => state.readiness.slice(0, 1),
            });
          }
          return Object.assign(Promise.resolve(state.branches), {
            limit: async () => state.branches.slice(0, 1),
          });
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
        return {
          onConflictDoUpdate: () => ({
            returning: async () => [vals],
          }),
        };
      },
    }),
  },
}));

import { GET, PUT } from "@/app/api/compliance/electronic-registry/route";

const BRANCH_1 = "11111111-1111-4111-8111-111111111111";
const BRANCH_2 = "22222222-2222-4222-8222-222222222222";

describe("LEG-02 — electronic_registry_readiness por empresa/sucursal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.branches = [{ id: BRANCH_1, companyId: "comp-1", name: "Sucursal Centro" }];
    state.readiness = [];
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

  it("GET devuelve OFF por defecto cuando no hay fila (null no activa obligaciones futuras)", async () => {
    const res = await GET(new NextRequest("http://localhost:3000/api/compliance/electronic-registry"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.legalMeta.enforcedToday).toBe(false);
    expect(body.data.legalMeta.effectiveFrom).toBe("2027-01-01");
    expect(body.data.items).toHaveLength(1);
    expect(body.data.items[0]).toMatchObject({
      branchId: BRANCH_1,
      status: "OFF",
      configured: false,
    });
  });

  it("PUT guarda WIRING/READY con auditoría en config_change_logs", async () => {
    const res = await PUT(
      new NextRequest("http://localhost:3000/api/compliance/electronic-registry", {
        method: "PUT",
        body: JSON.stringify({
          branchId: BRANCH_1,
          status: "WIRING",
          registrySystemName: "Reloj Checador Biométrico",
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data.status).toBe("WIRING");
    expect(body.data.registrySystemName).toBe("Reloj Checador Biométrico");
    expect(state.auditLogs).toHaveLength(1);
    expect(state.auditLogs[0].fieldName).toBe(`electronic_registry_readiness:${BRANCH_1}`);
  });

  it("PUT bloquea con 403 cuando un GERENTE intenta editar otra sucursal", async () => {
    requirePermissionApiMock.mockResolvedValue({
      ctx: {
        userId: "gerente-1",
        userRole: "GERENTE",
        userCompanyId: "comp-1",
        userBranchId: BRANCH_1,
      },
    });

    const res = await PUT(
      new NextRequest("http://localhost:3000/api/compliance/electronic-registry", {
        method: "PUT",
        body: JSON.stringify({
          branchId: BRANCH_2,
          status: "READY",
        }),
      }),
    );
    expect(res.status).toBe(403);
    expect(state.auditLogs).toHaveLength(0);
  });

  it("PUT devuelve 404 si la sucursal no pertenece a la empresa (cross-tenant)", async () => {
    state.branches = [];
    const res = await PUT(
      new NextRequest("http://localhost:3000/api/compliance/electronic-registry", {
        method: "PUT",
        body: JSON.stringify({
          branchId: BRANCH_2,
          status: "READY",
        }),
      }),
    );
    expect(res.status).toBe(404);
    expect(state.auditLogs).toHaveLength(0);
  });
});
