import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { companies, suppliers, cfdiRecibidos } from "@/lib/db/schema";
import { setTenantContext } from "@/lib/db/tenant-context";
import { persistirYConciliar, listarRecibidos } from "@/lib/services/cfdi-recibidos-service";
import { provisionRuntimeRole } from "./helpers/runtime-role";

const state = vi.hoisted(() => ({ connection: null as object | null, context: null as AsyncLocalStorage<object> | null, close: async () => {} }));
vi.mock("@/lib/db", async () => {
  // Misma base Postgres real por TCP: el transporte WebSocket no está disponible
  // en este entorno. El driver de aplicación no se modifica.
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const schema = await import("@/lib/db/schema");
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, connectionTimeoutMillis: 10000 });
  state.close = () => pool.end();
  return { db: new Proxy(drizzle(pool, { schema }), { get(target, key) {
    const connection = state.context?.getStore() ?? state.connection ?? target;
    const value = Reflect.get(connection, key);
    return typeof value === "function" ? value.bind(connection) : value;
  } }) };
});

afterAll(() => state.close());

beforeAll(async () => {
  state.context = new AsyncLocalStorage<object>();
  const host = (url: string) => new URL(url).hostname.replace(/-pooler(?=\.)/, "");
  expect(host(process.env.TEST_DATABASE_URL!) !== host(parse(readFileSync(".env")).DATABASE_URL)).toBe(true);
  await provisionRuntimeRole(["cfdi_recibidos", "suppliers", "payees", "purchase_orders", "operating_expenses"]);
});

it("QSR-12: dos transacciones runtime concurrentes conservan un único propietario coherente", async () => {
  const companyA = randomUUID(), companyB = randomUUID();
  const supplierA = randomUUID(), supplierB = randomUUID();
  const invoice = { uuid: randomUUID(), issuerTin: "AAA010101AAA", issuerName: "QSR concurrency fixture", total: 100, fecha: "2026-11-01" };
  try {
    await db.insert(companies).values([{ id: companyA, name: "QSR concurrent A" }, { id: companyB, name: "QSR concurrent B" }]);
    await db.insert(suppliers).values([
      { id: supplierA, companyId: companyA, name: "Supplier A", taxId: invoice.issuerTin },
      { id: supplierB, companyId: companyB, name: "Supplier B", taxId: invoice.issuerTin },
    ]);
    let ready = 0;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ingest = (companyId: string) => db.transaction(async tx => {
      try {
        await tx.execute(sql`SET LOCAL ROLE pulso_app`);
        await setTenantContext(tx, { companyId });
        if (++ready === 2) release();
        await gate;
        return await state.context!.run(tx, () => persistirYConciliar(companyId, [invoice]));
      } catch (error) { release(); throw error; }
    });
    const results = await Promise.allSettled([ingest(companyA), ingest(companyB)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const failures = results.filter(result => result.status === "rejected");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ reason: { statusCode: 409, details: { code: "CFDI_SYNC_CONFLICT" } } });
    const stored = await db.select().from(cfdiRecibidos).where(eq(cfdiRecibidos.invoiceUuid, invoice.uuid));
    expect(stored).toHaveLength(1);
    expect(stored[0].companyId).toBe([companyA, companyB][results.findIndex(result => result.status === "fulfilled")]);
    expect(stored[0].matchedSupplierId).toBe(stored[0].companyId === companyA ? supplierA : supplierB);
  } finally {
    // Sólo IDs creados por este caso, en la base aislada comprobada en beforeAll.
    await db.transaction(async tx => {
      await tx.delete(cfdiRecibidos).where(and(eq(cfdiRecibidos.invoiceUuid, invoice.uuid), inArray(cfdiRecibidos.companyId, [companyA, companyB])));
      await tx.delete(suppliers).where(inArray(suppliers.id, [supplierA, supplierB]));
      await tx.delete(companies).where(inArray(companies.id, [companyA, companyB]));
    });
  }
});

it("QSR-12: el rol runtime rechaza el UUID ajeno y mantiene intacto su propietario", async () => {
  const companyA = randomUUID(), companyB = randomUUID();
  const supplierA = randomUUID(), supplierB = randomUUID();
  const invoice = { uuid: randomUUID(), issuerTin: "AAA010101AAA", issuerName: "QSR fixture", total: 100, fecha: "2026-11-01" };
  const rollback = new Error("QSR fiscal fixture rollback");
  try {
    await expect(db.transaction(async tx => {
      await tx.insert(companies).values([{ id: companyA, name: "QSR fixture A" }, { id: companyB, name: "QSR fixture B" }]);
      await tx.insert(suppliers).values([
        { id: supplierA, companyId: companyA, name: "Supplier A", taxId: invoice.issuerTin },
        { id: supplierB, companyId: companyB, name: "Supplier B", taxId: invoice.issuerTin },
      ]);
      await tx.execute(sql`SET LOCAL ROLE pulso_app`);
      const role = await tx.execute<{ rolbypassrls: boolean; rolsuper: boolean }>(sql`SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user`);
      expect(role.rows[0]).toMatchObject({ rolbypassrls: false, rolsuper: false });
      state.connection = tx;
      await setTenantContext(tx, { companyId: companyA });
      await persistirYConciliar(companyA, [invoice], "qsr-request-a");
      const before = await tx.select().from(cfdiRecibidos).where(eq(cfdiRecibidos.invoiceUuid, invoice.uuid));
      await setTenantContext(tx, { companyId: companyB });
      try {
        await expect(tx.transaction(async attempt => {
          state.connection = attempt;
          await persistirYConciliar(companyB, [invoice], "qsr-request-b");
        })).rejects.toMatchObject({ statusCode: 409, details: { code: "CFDI_SYNC_CONFLICT" } });
      } finally { state.connection = tx; }
      expect((await listarRecibidos(companyB)).items).toEqual([]);
      await setTenantContext(tx, { companyId: companyA });
      expect(await tx.select().from(cfdiRecibidos).where(eq(cfdiRecibidos.invoiceUuid, invoice.uuid))).toEqual(before);
      expect(before[0]).toMatchObject({ companyId: companyA, matchedSupplierId: supplierA });
      throw rollback;
    })).rejects.toBe(rollback);
  } finally { state.connection = null; }
});
