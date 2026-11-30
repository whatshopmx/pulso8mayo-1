import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * QSR-16 — el recibo de lectura pasa por la misma audiencia que el listado.
 *
 * La política pura está cubierta en `tests/unit/qsr/communications-access.test.ts`.
 * Aquí se verifica el cableado: que la ruta responda 404 (sin registrar nada) a
 * un borrador, a un mensaje individual ajeno y a otra empresa, y que sí registre
 * la lectura cuando la publicación está dirigida al actor.
 */

type Row = Record<string, unknown>;

const state = vi.hoisted(() => ({
  announcements: [] as Row[],
  receipts: [] as Row[],
  profiles: [] as Row[],
  inserts: [] as Row[],
  updates: [] as Row[],
}));

vi.mock("@/lib/db", async () => {
  // `getTableName` es la forma real de identificar la tabla: la ruta consulta
  // `employee_profiles` (departamento), `communication_read_receipts` y las
  // comunicaciones por el mismo `db.select`.
  const { getTableName } = await import("drizzle-orm");
  const select = () => ({
    from: (table: unknown) => {
      const name = getTableName(table as never);
      const rows = () => {
        if (name === "employee_profiles") return state.profiles;
        if (name === "communication_read_receipts") return state.receipts;
        return state.announcements;
      };
      const chain = {
        where: () => chain,
        leftJoin: () => chain,
        orderBy: () => chain,
        offset: () => chain,
        limit: async () => rows(),
        then: (resolve: (value: Row[]) => unknown) => Promise.resolve(rows()).then(resolve),
      };
      return chain;
    },
  });
  return {
    db: {
      select,
      insert: () => ({
        values: async (values: Row) => {
          state.inserts.push(values);
          state.receipts.push(values);
        },
      }),
      update: () => ({
        set: () => ({
          where: async (condition: unknown) => {
            state.updates.push({ condition });
          },
        }),
      }),
    },
  };
});

vi.mock("@/lib/tenant-context", () => ({
  requireTenant: vi.fn(async () => ({ id: "company-a", userId: "empleado-1" })),
  requireAuth: vi.fn(async () => ({ user: { id: "empleado-1", role: "EMPLEADO", companyId: "company-a", branchId: "branch-a1", email: "e@x.mx" } })),
}));

import { POST } from "@/app/api/communications/announcements/[id]/read/route";

const llamar = (id: string) => POST(
  { url: `http://localhost/api/communications/announcements/${id}/read` } as never,
  { params: Promise.resolve({ id }) },
);

const publicacion = (over: Row = {}): Row => ({
  id: "anuncio",
  companyId: "company-a",
  branchId: "branch-a1",
  status: "SENT",
  targetType: "DEPARTMENT",
  targetIds: ["COCINA"],
  targetRoles: null,
  createdBy: "admin",
  ...over,
});

beforeEach(() => {
  state.announcements = [];
  state.receipts = [];
  state.inserts = [];
  state.updates = [];
  state.profiles = [{ userId: "empleado-1", department: "COCINA" }];
});

describe("QSR-16: recibo de lectura por audiencia", () => {
  it("registra la lectura de una publicación dirigida al departamento del actor", async () => {
    state.announcements = [publicacion()];
    state.receipts = [];
    const response = await llamar("anuncio");
    expect(response.status).toBe(200);
    expect(state.inserts).toHaveLength(1);
    expect(state.inserts[0]).toMatchObject({ communicationId: "anuncio", userId: "empleado-1" });
    expect(state.updates).toHaveLength(1);
  });

  it("deniega con 404 el borrador y no escribe nada", async () => {
    state.announcements = [publicacion({ status: "DRAFT" })];
    const response = await llamar("anuncio");
    expect(response.status).toBe(404);
    expect(state.inserts).toEqual([]);
    expect(state.updates).toEqual([]);
  });

  it("deniega un mensaje individual dirigido a otra persona", async () => {
    state.announcements = [publicacion({ targetType: "INDIVIDUAL", targetIds: ["otro-empleado"] })];
    const response = await llamar("anuncio");
    expect(response.status).toBe(404);
    expect(state.inserts).toEqual([]);
  });

  it("deniega una publicación de otra sucursal", async () => {
    state.announcements = [publicacion({ branchId: "branch-a2", targetIds: ["branch-a2"] })];
    const response = await llamar("anuncio");
    expect(response.status).toBe(404);
    expect(state.inserts).toEqual([]);
  });

  it("mantiene el 403 para comunicaciones de otra empresa", async () => {
    state.announcements = [publicacion({ companyId: "company-b" })];
    const response = await llamar("anuncio");
    expect(response.status).toBe(403);
    expect(state.inserts).toEqual([]);
  });
});
