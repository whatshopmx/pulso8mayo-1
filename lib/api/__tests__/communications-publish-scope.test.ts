import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * QSR-17 — el cableado de publicación aplica la política de alcance.
 *
 * `tests/unit/qsr/communications-publish-scope.test.ts` cubre la decisión pura.
 * Aquí se verifica que las rutas la usen: un gerente no publica para toda la
 * empresa ni en otra sucursal, una audiencia nominal sin destinatarios no se
 * publica, y ni PATCH ni DELETE alcanzan comunicaciones de otra empresa o
 * aceptan estado, autor o métricas desde el cuerpo.
 */

type Row = Record<string, unknown>;

// UUID reales: el esquema valida `z.string().uuid()` en branchId.
const A1 = 'dddddddd-0000-4000-8000-000000000011';
const A2 = 'dddddddd-0000-4000-8000-000000000012';

const state = vi.hoisted(() => ({
  rows: {
    employee_communications: [] as Row[],
    users: [] as Row[],
    employee_profiles: [] as Row[],
  },
  inserts: [] as Array<Row>,
  updates: [] as Array<Row>,
  deletes: [] as number[],
}));

vi.mock("@/lib/db", async () => {
  const { getTableName } = await import("drizzle-orm");
  const { PgDialect } = await import("drizzle-orm/pg-core");
  const dialect = new PgDialect();
  const rowsOf = (table: unknown) => state.rows[getTableName(table as never) as keyof typeof state.rows] ?? [];

  /** Sólo evalúa igualdades e IN; basta para demostrar el filtro de empresa. */
  const matches = (row: Row, where?: unknown) => {
    if (!where) return true;
    const { sql, params } = dialect.sqlToQuery(where as never);
    for (const match of sql.matchAll(/"([\w]+)"\."([\w]+)"\s*=\s*\$(\d+)/g)) {
      if (row[match[2]] !== params[Number(match[3]) - 1]) return false;
    }
    for (const match of sql.matchAll(/"([\w]+)"\."([\w]+)"\s+in\s*\(([^)]+)\)/gi)) {
      const values = [...match[3].matchAll(/\$(\d+)/g)].map(parameter => params[Number(parameter[1]) - 1]);
      if (!values.includes(row[match[2]] as never)) return false;
    }
    return true;
  };

  const select = () => {
    const chain = (table: unknown, where?: unknown) => ({
      from: (next: unknown) => chain(next, where),
      leftJoin: () => chain(table, where),
      where: (condition: unknown) => chain(table, condition),
      orderBy: () => chain(table, where),
      offset: () => chain(table, where),
      limit: async () => rowsOf(table).filter(row => matches(row, where)),
      then: (resolve: (value: Row[]) => unknown) => Promise.resolve(rowsOf(table).filter(row => matches(row, where))).then(resolve),
    });
    return {
      from: (table: unknown) => chain(table),
    };
  };

  return {
    db: {
      select,
      insert: (table: unknown) => ({
        values: (values: Row) => ({
          returning: async () => {
            state.inserts.push({ table: getTableName(table as never), ...values });
            return [values];
          },
        }),
      }),
      update: (table: unknown) => ({
        set: (values: Row) => ({
          where: (condition: unknown) => ({
            returning: async () => {
              state.updates.push({ table: getTableName(table as never), ...values, condition });
              return [values];
            },
          }),
        }),
      }),
      delete: (table: unknown) => ({
        where: (condition: unknown) => ({
          returning: async () => {
            state.deletes.push(1);
            return rowsOf(table).filter(row => matches(row, condition));
          },
        }),
      }),
    },
  };
});

vi.mock("@/lib/api/with-auth", () => {
  const make = (handler: (request: unknown, context: unknown) => unknown) => handler;
  return { withTenantAuth: make, withRoleAuth: (_roles: unknown, handler: (request: unknown, context: unknown) => unknown) => handler };
});

const AUTH = (over: Row = {}) => ({
  auth: {
    tenantId: "company-a",
    branchId: A1,
    user: { id: "actor", role: "GERENTE", companyId: "company-a", branchId: A1, email: "a@x.mx" },
    ...over,
  },
});

vi.mock("@/lib/branch-scope", async () => {
  const actual = await import("@/lib/branch-scope");
  return {
    ...actual,
    assertBranchOfCompany: vi.fn(async () => undefined),
  };
});

vi.mock("@/lib/inngest/client", () => ({ inngest: { send: vi.fn(async () => undefined) } }));

import { POST as crearAnuncio, PATCH as editarAnuncio, DELETE as borrarAnuncio } from "@/app/api/communications/announcements/route";

const request = (body: Row) => ({ url: "http://localhost/api/communications/announcements", json: async () => body }) as never;

const anuncio = (over: Row = {}): Row => ({
  id: "anuncio",
  company_id: "company-a",
  companyId: "company-a",
  branch_id: A1,
  branchId: A1,
  status: "SENT",
  target_type: "BRANCH",
  targetType: "BRANCH",
  target_ids: [A1],
  targetIds: [A1],
  target_roles: null,
  targetRoles: null,
  created_by: "admin",
  createdBy: "admin",
  title: "Aviso",
  content: "Contenido",
  ...over,
});

const cuerpoBase = (over: Row = {}) => ({
  communicationType: "ANNOUNCEMENT",
  title: "Aviso",
  content: "Contenido",
  targetType: "BRANCH",
  targetIds: [A1],
  ...over,
});

beforeEach(() => {
  state.rows.employee_communications = [];
  state.rows.users = [];
  state.rows.employee_profiles = [];
  state.inserts = [];
  state.updates = [];
  state.deletes = [];
});

describe("QSR-17: creación de anuncios", () => {
  it("un gerente no publica para toda la empresa", async () => {
    const response = await crearAnuncio(request(cuerpoBase({ targetType: "COMPANY", targetIds: [] })), AUTH() as never);
    expect(response.status).toBe(403);
    expect(state.inserts).toEqual([]);
  });

  it("un gerente no publica en otra sucursal omitiendo o cambiando branchId", async () => {
    const porId = await crearAnuncio(
      request(cuerpoBase({ branchId: A2, targetType: "BRANCH", targetIds: [A2] })),
      AUTH() as never,
    );
    expect(porId.status).toBe(403);

    const porAudiencia = await crearAnuncio(
      request(cuerpoBase({ targetType: "BRANCH", targetIds: [A2] })),
      AUTH() as never,
    );
    expect(porAudiencia.status).toBe(403);
    expect(state.inserts).toEqual([]);
  });

  it("una audiencia nominal sin destinatarios no se publica", async () => {
    const response = await crearAnuncio(
      request(cuerpoBase({ targetType: "INDIVIDUAL", targetIds: [] })),
      AUTH({ user: { id: "admin", role: "ADMIN", companyId: "company-a", branchId: null, email: "a@x.mx" }, branchId: null }) as never,
    );
    expect(response.status).toBe(400);
    expect(state.inserts).toEqual([]);
  });

  it("el gerente publica en su sucursal y la fila guarda la sucursal de la sesión", async () => {
    state.rows.users = [
      { id: "u1", company_id: "company-a", companyId: "company-a", branch_id: A1, branchId: A1, deleted_at: null, deletedAt: null, role: "EMPLEADO" },
      { id: "u2", companyId: "company-a", branchId: A2, deletedAt: null, role: "EMPLEADO" },
    ];
    const response = await crearAnuncio(
      request(cuerpoBase({ targetType: "BRANCH", targetIds: undefined })),
      AUTH() as never,
    );
    expect(response.status).toBe(201);
    expect(state.inserts[0]).toMatchObject({ companyId: "company-a", branchId: A1, createdBy: "actor" });
  });
});

describe("QSR-17: edición y borrado", () => {
  it("PATCH no alcanza una comunicación de otra empresa y no escribe", async () => {
    state.rows.employee_communications = [anuncio({ company_id: "company-b", companyId: "company-b" })];
    const response = await editarAnuncio(
      { url: "http://localhost/api/communications/announcements?id=anuncio", json: async () => ({ title: "x" }) } as never,
      AUTH() as never,
    );
    expect(response.status).toBe(404);
    expect(state.updates).toEqual([]);
  });

  it("PATCH sólo cambia contenido, fijado y canales: ignora estado, autor y métricas", async () => {
    state.rows.employee_communications = [anuncio()];
    const response = await editarAnuncio(
      {
        url: "http://localhost/api/communications/announcements?id=anuncio",
        json: async () => ({
          title: "Editado",
          content: "Nuevo",
          isPinned: true,
          status: "READ",
          createdBy: "otro",
          companyId: "company-b",
          readCount: 99,
          totalRecipients: 99,
          sentAt: "2026-01-01T00:00:00Z",
        }),
      } as never,
      AUTH() as never,
    );
    expect(response.status).toBe(200);
    const escrito = state.updates[0];
    expect(escrito).toMatchObject({ title: "Editado", content: "Nuevo", isPinned: true });
    expect(escrito).not.toHaveProperty("status");
    expect(escrito).not.toHaveProperty("createdBy");
    expect(escrito).not.toHaveProperty("companyId");
    expect(escrito).not.toHaveProperty("readCount");
    expect(escrito).not.toHaveProperty("totalRecipients");
    expect(escrito).not.toHaveProperty("sentAt");
  });

  it("PATCH sin campos editables no toca la fila", async () => {
    state.rows.employee_communications = [anuncio()];
    const response = await editarAnuncio(
      { url: "http://localhost/api/communications/announcements?id=anuncio", json: async () => ({ status: "READ" }) } as never,
      AUTH() as never,
    );
    expect(response.status).toBe(400);
    expect(state.updates).toEqual([]);
  });

  it("DELETE no borra de otra empresa ni de otra sucursal", async () => {
    state.rows.employee_communications = [anuncio({ company_id: "company-b", companyId: "company-b" })];
    const ajena = await borrarAnuncio(
      { url: "http://localhost/api/communications/announcements?id=anuncio" } as never,
      AUTH() as never,
    );
    expect(ajena.status).toBe(404);
    expect(state.deletes).toEqual([]);

    state.rows.employee_communications = [anuncio({ company_id: "company-a", companyId: "company-a", branch_id: A2, branchId: A2 })];
    const otraSucursal = await borrarAnuncio(
      { url: "http://localhost/api/communications/announcements?id=anuncio" } as never,
      AUTH() as never,
    );
    expect(otraSucursal.status).toBe(404);
    expect(state.deletes).toEqual([]);
  });

  it("DELETE borra lo propio de la empresa", async () => {
    state.rows.employee_communications = [anuncio()];
    const response = await borrarAnuncio(
      { url: "http://localhost/api/communications/announcements?id=anuncio" } as never,
      AUTH() as never,
    );
    expect(response.status).toBe(200);
    expect(state.deletes).toHaveLength(1);
  });
});
