import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";

import { POST as createRecipe } from "@/app/api/inventory/recipes/route";
import { PUT as updateRecipe, DELETE as deleteRecipe } from "@/app/api/inventory/recipes/[id]/route";
import { POST as postProduction } from "@/app/api/inventory/production/route";
import { GET as getLocations, POST as createLocation } from "@/app/api/inventory/storage-locations/route";

import {
  SUCURSAL_A_1,
  SUCURSAL_B_1,
  adminA,
  empleadoA1,
  type SessionFixture,
} from "../../fixtures/tenant-isolation";

vi.mock("@/lib/db", () => {
  const mockDb: Record<string, unknown> = {
    select: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    execute: vi.fn(async () => ({ rows: [] })),
  };
  mockDb.transaction = vi.fn(async (fn: (tx: typeof mockDb) => Promise<unknown>) => fn(mockDb));
  return { db: mockDb };
});

vi.mock("@/lib/auth", () => ({
  getSession: vi.fn(),
}));

function setSession(actor: SessionFixture | { id: string; companyId: string; role?: string; branchId?: string | null }) {
  vi.mocked(getSession).mockResolvedValue({
    user: {
      id: actor.id,
      companyId: actor.companyId,
      role: actor.role,
      branchId: actor.branchId ?? null,
    },
    session: { id: "s1" },
  } as never);
}

function mockSelectQueue(responses: Array<unknown[]>) {
  const queue = [...responses];
  vi.mocked(db.select).mockImplementation(() => {
    const rows = queue.shift() ?? [];
    const chain: Record<string, unknown> = {};
    const resolve = () => Promise.resolve(rows);
    chain.from = vi.fn().mockReturnValue(chain);
    chain.where = vi.fn().mockReturnValue(chain);
    chain.orderBy = vi.fn().mockReturnValue(chain);
    chain.limit = vi.fn().mockImplementation(resolve);
    chain.then = (onFulfilled: (v: unknown) => unknown, onRejected?: (e: unknown) => unknown) =>
      resolve().then(onFulfilled, onRejected);
    return chain as never;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  setSession(adminA);
});

describe("INV-REM-02: RBAC y alcance en recetas, producción y ubicaciones", () => {
  it("POST/PUT/DELETE /api/inventory/recipes rechaza EMPLEADO con 403", async () => {
    setSession(empleadoA1);
    const id = "00000000-0000-4000-8000-000000000201";

    const resPost = await createRecipe(
      new NextRequest("http://localhost/api/inventory/recipes", {
        method: "POST",
        body: JSON.stringify({ name: "Salsa", baseYield: 1, unit: "L", priceSelling: 10, items: [] }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resPost.status).toBe(403);

    const resPut = await updateRecipe(
      new NextRequest(`http://localhost/api/inventory/recipes/${id}`, {
        method: "PUT",
        body: JSON.stringify({ name: "Salsa", baseYield: 1, unit: "L", priceSelling: 10, items: [] }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id }) },
    );
    expect(resPut.status).toBe(403);

    const resDel = await deleteRecipe(
      new NextRequest(`http://localhost/api/inventory/recipes/${id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id }) },
    );
    expect(resDel.status).toBe(403);
  });

  it("PUT /api/inventory/recipes/[id] devuelve 404 si la receta pertenece a otra empresa sin ejecutar transacción", async () => {
    const id = "00000000-0000-4000-8000-000000000202";
    mockSelectQueue([[]]); // receta no encontrada en tenant

    const res = await updateRecipe(
      new NextRequest(`http://localhost/api/inventory/recipes/${id}`, {
        method: "PUT",
        body: JSON.stringify({ name: "Hijack", baseYield: 1, unit: "L", priceSelling: 10, items: [] }),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id }) },
    );

    expect(res.status).toBe(404);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("POST /api/inventory/production rechaza EMPLEADO con 403", async () => {
    setSession(empleadoA1);
    const res = await postProduction(
      new NextRequest("http://localhost/api/inventory/production", {
        method: "POST",
        body: JSON.stringify({
          recipeId: "00000000-0000-4000-8000-000000000201",
          plannedQuantity: 5,
          plannedDate: new Date().toISOString(),
        }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(res.status).toBe(403);
  });

  it("storage-locations no hace fallback a ADMIN cuando role falta y rechaza sucursal ajena", async () => {
    // Sin rol -> fallback a EMPLEADO -> 403 en POST
    setSession({ id: "u-no-role", companyId: adminA.companyId, role: undefined, branchId: SUCURSAL_A_1 });
    const resNoRole = await createLocation(
      new NextRequest("http://localhost/api/inventory/storage-locations", {
        method: "POST",
        body: JSON.stringify({ name: "Cámara Fría", branchId: SUCURSAL_A_1 }),
        headers: { "content-type": "application/json" },
      }),
    );
    expect(resNoRole.status).toBe(403);

    // Admin con sucursal de otra empresa -> 400
    setSession(adminA);
    mockSelectQueue([[]]); // assertBranchOfCompany falla
    const resCross = await getLocations(
      new NextRequest(`http://localhost/api/inventory/storage-locations?branchId=${SUCURSAL_B_1}`),
    );
    expect(resCross.status).toBe(400);
  });
});
