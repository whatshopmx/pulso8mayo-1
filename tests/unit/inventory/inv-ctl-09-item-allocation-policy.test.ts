/**
 * INV-CTL-09 — política FEFO/FIFO configurable por insumo.
 *
 * Cubre:
 * - el resolutor puro de política del insumo (FEFO/FIFO, default FEFO)
 * - asignación real sobre PGlite respetando la política persistida del insumo
 * - aislamiento por empresa y rechazo de política/reloj inyectados en el request
 * - lotes sin caducidad elegibles sólo en FIFO y lotes vencidos excluidos en ambas
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { branches, inventoryBatches, inventoryItems } from "@/lib/db/schema";
import {
  allocateEligibleBatches,
  resolveItemAllocationPolicy,
} from "@/lib/services/batch-allocation-policy";
import { allocateFEFO, allocateScopedBatches } from "@/lib/services/fefo-allocator";

const state = vi.hoisted(() => ({ close: async () => {} }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client) };
});

const companyA = "aaaaaaaa-0000-4000-8000-000000000001";
const companyB = "bbbbbbbb-0000-4000-8000-000000000001";
const branchA = "aaaaaaaa-0000-4000-8000-000000000011";
const branchB = "bbbbbbbb-0000-4000-8000-000000000011";
const itemA = "aaaaaaaa-0000-4000-8000-000000000021";
const itemB = "bbbbbbbb-0000-4000-8000-000000000021";
const now = new Date("2026-10-26T12:00:00Z");
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const request = { companyId: companyA, branchId: branchA, itemId: itemA, quantity: "1.2500" };

async function seedBatch(n: number, overrides: Partial<typeof inventoryBatches.$inferInsert> = {}) {
  await db.insert(inventoryBatches).values({
    id: id(n),
    itemId: itemA,
    branchId: branchA,
    initialQuantity: "2.0000",
    currentQuantity: "1.0000",
    unitCost: 123,
    status: "AVAILABLE",
    expirationDate: new Date("2026-11-01T00:00:00Z"),
    receivedAt: new Date("2026-10-20T00:00:00Z"),
    createdAt: new Date("2026-10-20T01:00:00Z"),
    ...overrides,
  });
}

async function setPolicy(itemId: string, policy: "FEFO" | "FIFO" | null) {
  if (policy === null) {
    await db.execute(sql`UPDATE inventory_items SET batch_allocation_policy = NULL WHERE id = ${itemId}`);
    return;
  }
  await db.execute(sql`UPDATE inventory_items SET batch_allocation_policy = ${policy} WHERE id = ${itemId}`);
}

const scopedPlan = (
  overrides: Partial<typeof request> & { batchId?: string } = {},
) => db.transaction((tx) => allocateScopedBatches(tx, { ...request, ...overrides }));

beforeAll(async () => {
  for (const table of [branches, inventoryItems, inventoryBatches]) {
    const config = getTableConfig(table);
    const columns = config.columns.map((column) => {
      const type = column.getSQLType();
      return `"${column.name}" ${/^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(type) ? type : "text"}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(", ")})`));
  }
  await db.execute(sql`
    INSERT INTO branches (id, company_id) VALUES (${branchA}, ${companyA}), (${branchB}, ${companyB})
  `);
  await db.execute(sql`
    INSERT INTO inventory_items (id, company_id) VALUES (${itemA}, ${companyA}), (${itemB}, ${companyB})
  `);
}, 60_000);

beforeEach(async () => {
  await db.execute(sql`TRUNCATE inventory_batches`);
  await db.execute(sql`UPDATE inventory_items SET batch_allocation_policy = NULL`);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => state.close());

describe("INV-CTL-09 — resolveItemAllocationPolicy", () => {
  it("resuelve FEFO/FIFO y cae a FEFO cuando falta política", () => {
    expect(resolveItemAllocationPolicy("FEFO")).toEqual({ strategy: "FEFO", expiration: "UNKNOWN" });
    expect(resolveItemAllocationPolicy("FIFO")).toEqual({ strategy: "FIFO", expiration: "NONE" });
    expect(resolveItemAllocationPolicy(null)).toEqual({ strategy: "FEFO", expiration: "UNKNOWN" });
    expect(resolveItemAllocationPolicy(undefined)).toEqual({ strategy: "FEFO", expiration: "UNKNOWN" });
  });

  it("la política pura FIFO permite fecha nula y ordena por recepción antes que FEFO", () => {
    const olderUndated = {
      id: "a",
      companyId: request.companyId,
      branchId: request.branchId,
      itemId: request.itemId,
      status: "AVAILABLE",
      currentQuantity: "1.0000",
      unitCost: 1,
      expirationDate: null,
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      createdAt: new Date("2026-10-01T00:00:00Z"),
    };
    const newerDated = {
      ...olderUndated,
      id: "b",
      expirationDate: new Date("2026-10-27T00:00:00Z"),
      receivedAt: new Date("2026-10-20T00:00:00Z"),
      createdAt: new Date("2026-10-20T00:00:00Z"),
    };
    const base = { ...request, now };

    expect(
      allocateEligibleBatches([newerDated, olderUndated], {
        ...base,
        policy: resolveItemAllocationPolicy("FIFO"),
      }).allocations.map((a) => a.batchId),
    ).toEqual(["a", "b"]);
    expect(
      allocateEligibleBatches([newerDated, olderUndated], {
        ...base,
        policy: resolveItemAllocationPolicy("FEFO"),
      }).allocations.map((a) => a.batchId),
    ).toEqual(["b"]);
  });
});

describe("INV-CTL-09 — asignación con política persistida por insumo", () => {
  it("FIFO toma el lote recibido más antiguo aunque otro venza antes y acepta lotes sin caducidad", async () => {
    await setPolicy(itemA, "FIFO");
    await seedBatch(1, {
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      expirationDate: null,
    });
    await seedBatch(2, {
      receivedAt: new Date("2026-10-20T00:00:00Z"),
      expirationDate: new Date("2026-10-27T00:00:00Z"),
    });

    const plan = await scopedPlan();
    expect(plan.allocations.map((a) => a.batchId)).toEqual([id(1), id(2)]);
    expect(plan.allocatedQuantity).toBe(1.25);
  });

  it("FEFO toma primero la caducidad más próxima y excluye lotes sin caducidad", async () => {
    await setPolicy(itemA, "FEFO");
    await seedBatch(1, {
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      expirationDate: null,
    });
    await seedBatch(2, {
      receivedAt: new Date("2026-10-20T00:00:00Z"),
      expirationDate: new Date("2026-10-27T00:00:00Z"),
    });
    await seedBatch(3, {
      receivedAt: new Date("2026-10-25T00:00:00Z"),
      expirationDate: new Date("2026-10-26T18:00:00Z"),
    });

    const plan = await scopedPlan();
    expect(plan.allocations.map((a) => a.batchId)).toEqual([id(3), id(2)]);
  });

  it("sin política persistida (filas previas/nulas) conserva FEFO por defecto", async () => {
    await setPolicy(itemA, null);
    await seedBatch(1, { expirationDate: null, receivedAt: new Date("2026-10-01T00:00:00Z") });
    await seedBatch(2, { expirationDate: new Date("2026-10-27T00:00:00Z") });

    const plan = await scopedPlan();
    expect(plan.allocations.map((a) => a.batchId)).toEqual([id(2)]);
  });

  it.each(["FEFO", "FIFO"] as const)("%s excluye lotes vencidos aunque estén AVAILABLE", async (policy) => {
    await setPolicy(itemA, policy);
    await seedBatch(1, {
      expirationDate: new Date(now.getTime() - 1),
      receivedAt: new Date("2026-10-01T00:00:00Z"),
    });
    await seedBatch(2, {
      expirationDate: policy === "FIFO" ? null : new Date("2026-10-27T00:00:00Z"),
    });

    const plan = await scopedPlan();
    expect(plan.allocations.map((a) => a.batchId)).toEqual([id(2)]);
  });

  it("un ítem de otra empresa no influye en la política ni en los lotes elegidos", async () => {
    await setPolicy(itemB, "FIFO");
    await seedBatch(1, {
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      expirationDate: null,
    });
    await seedBatch(2, { itemId: itemB, branchId: branchB });

    // itemA sigue en FEFO por defecto: el lote sin caducidad no es elegible.
    const planA = await scopedPlan();
    expect(planA.allocations).toEqual([]);

    // Pedir el ítem de otra empresa desde companyA no lee su política ni sus lotes.
    const crossTenant = await scopedPlan({ itemId: itemB });
    expect(crossTenant.allocations).toEqual([]);

    // En su propia empresa, itemB sí usa FIFO y asigna su lote.
    const ownTenant = await scopedPlan({ companyId: companyB, branchId: branchB, itemId: itemB });
    expect(ownTenant.allocations.map((a) => a.batchId)).toEqual([id(2)]);

    await setPolicy(itemA, "FEFO");
    await seedBatch(3, {
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      expirationDate: new Date("2026-10-27T00:00:00Z"),
    });
    const fefo = await scopedPlan();
    expect(fefo.allocations.map((a) => a.batchId)).toEqual([id(3)]);
  });

  it("ignora policy y now manipulados en el request: manda la política del insumo y el reloj del servidor", async () => {
    await setPolicy(itemA, "FIFO");
    await seedBatch(1, {
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      expirationDate: null,
    });
    await seedBatch(2, {
      expirationDate: new Date("2026-10-27T00:00:00Z"),
    });

    const injected = {
      ...request,
      policy: { strategy: "FEFO", expiration: "UNKNOWN" },
      now: new Date("2000-01-01T00:00:00Z"),
    };
    const plan = await db.transaction((tx) => allocateScopedBatches(tx, injected as never));
    expect(plan.allocations.map((a) => a.batchId)).toEqual([id(1), id(2)]);
  });

  it("allocateFEFO delega en la política del insumo y conserva guards de cantidad/ítem inexistente", async () => {
    await setPolicy(itemA, "FIFO");
    await seedBatch(1, {
      receivedAt: new Date("2026-10-01T00:00:00Z"),
      expirationDate: null,
    });
    await seedBatch(2, {
      receivedAt: new Date("2026-10-20T00:00:00Z"),
      expirationDate: new Date("2026-10-27T00:00:00Z"),
    });

    const fifo = await db.transaction((tx) => allocateFEFO(tx, itemA, branchA, 1));
    expect(fifo.map((a) => a.batchId)).toEqual([id(1)]);

    await setPolicy(itemA, "FEFO");
    const fefo = await db.transaction((tx) => allocateFEFO(tx, itemA, branchA, 1));
    expect(fefo.map((a) => a.batchId)).toEqual([id(2)]);

    expect(await db.transaction((tx) => allocateFEFO(tx, itemA, branchA, 0))).toEqual([]);
    expect(await db.transaction((tx) => allocateFEFO(tx, itemA, branchA, Number.NaN))).toEqual([]);
    expect(
      await db.transaction((tx) => allocateFEFO(tx, "99999999-9999-4999-8999-999999999999", branchA, 1)),
    ).toEqual([]);
  });
});
