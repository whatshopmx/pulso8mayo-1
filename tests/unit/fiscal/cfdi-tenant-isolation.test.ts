import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { cfdiRecibidos, suppliers, payees, purchaseOrders, operatingExpenses } from "@/lib/db/schema";
import { persistirYConciliar, listarRecibidos } from "@/lib/services/cfdi-recibidos-service";

const state = vi.hoisted(() => ({ close: async () => {} }));
vi.mock("@/lib/db", async () => {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const client = new PGlite();
  state.close = () => client.close();
  return { db: drizzle(client) };
});
const id = (n: number) => `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
const tables = [cfdiRecibidos, suppliers, payees, purchaseOrders, operatingExpenses];
const invoice = { uuid: "audit-fiscal-uuid", issuerTin: "AAA010101AAA", issuerName: "Emisor", total: 100, fecha: "2026-11-01" };
beforeAll(async () => {
  // SQL real e índice único; sin FK/NOT NULL para reproducir referencias legacy
  // corruptas. RLS y permisos del rol runtime se verifican en integración.
  for (const table of tables) {
    const config = getTableConfig(table);
    const columns = config.columns.map(column => {
      const type = column.getSQLType();
      return `"${column.name}" ${/^(uuid|text|boolean|integer|numeric|timestamp|jsonb|varchar)/.test(type) ? type : "text"}${column.name === "id" ? " DEFAULT gen_random_uuid() PRIMARY KEY" : ""}${column.name === "invoice_uuid" ? " UNIQUE" : ""}${column.name === "created_at" ? " DEFAULT now()" : ""}`;
    });
    await db.execute(sql.raw(`CREATE TABLE "${config.name}" (${columns.join(",")})`));
  }
}, 60000);
beforeEach(async () => {
  await db.execute(sql`TRUNCATE cfdi_recibidos, suppliers, payees, purchase_orders, operating_expenses`);
  await db.insert(suppliers).values([
    { id: id(11), companyId: id(1), name: "Proveedor A", taxId: invoice.issuerTin },
    { id: id(12), companyId: id(2), name: "Proveedor B", taxId: invoice.issuerTin },
  ]);
});
afterAll(() => state.close());

async function document(kind: "purchase" | "expense", companyId: string) {
  if (kind === "purchase") {
    await db.execute(sql`INSERT INTO purchase_orders (id,company_id,supplier_id,po_number,total_amount) VALUES (${id(31)},${companyId},${id(11)},'OC',10000)`);
  } else {
    await db.update(suppliers).set({ taxId: "OTHER" }).where(eq(suppliers.id, id(11)));
    await db.execute(sql`INSERT INTO payees (id,company_id,name,tax_id) VALUES (${id(21)},${id(1)},'Payee A',${invoice.issuerTin})`);
    await db.execute(sql`INSERT INTO operating_expenses (id,company_id,payee_id,description,amount) VALUES (${id(41)},${companyId},${id(21)},'Gasto',10000)`);
  }
}

describe("QSR-12: escrituras y lecturas de CFDI aisladas por empresa", () => {
  it.each(["purchase", "expense"] as const)("concilia un documento propio: %s", async kind => {
    await document(kind, id(1));
    await persistirYConciliar(id(1), [invoice]);
    const [stored] = await db.select().from(cfdiRecibidos);
    expect(stored.conciliationStatus).toBe("CONCILIADA");
    const visible = (await listarRecibidos(id(1))).items[0];
    expect(kind === "purchase" ? visible.poNumber : visible.gastoDescripcion).toBe(kind === "purchase" ? "OC" : "Gasto");
  });

  it.each(["purchase", "expense"] as const)("no concilia un documento ajeno con una contraparte propia: %s", async kind => {
    await document(kind, id(2));
    await persistirYConciliar(id(1), [invoice]);
    const [stored] = await db.select().from(cfdiRecibidos);
    expect(stored).toMatchObject({ conciliationStatus: "SIN_MATCH", matchedPurchaseOrderId: null, matchedExpenseId: null });
  });

  it("conserva la ingesta y actualización idempotente de la empresa propietaria", async () => {
    await persistirYConciliar(id(1), [invoice], "request-a");
    await persistirYConciliar(id(1), [{ ...invoice, total: 120 }], "request-a-2");
    const rows = await db.select().from(cfdiRecibidos);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ companyId: id(1), amountCents: 12000, matchedSupplierId: id(11), downloadRequestId: "request-a-2" });
    expect((await listarRecibidos(id(1))).items[0].proveedorNombre).toBe("Proveedor A");
  });

  it("rechaza un UUID ajeno sin modificar ni revelar sus referencias", async () => {
    await persistirYConciliar(id(1), [invoice], "request-a");
    const before = await db.select().from(cfdiRecibidos);
    await expect(persistirYConciliar(id(2), [{ ...invoice, total: 999 }], "request-b"))
      .rejects.toMatchObject({ statusCode: 409, details: { code: "CFDI_SYNC_CONFLICT" } });
    expect(await db.select().from(cfdiRecibidos)).toEqual(before);
    expect((await listarRecibidos(id(1))).items[0].proveedorNombre).toBe("Proveedor A");
    expect((await listarRecibidos(id(2))).items).toEqual([]);
  });

  it("dos ingestas simultáneas de empresas distintas dejan un único propietario coherente", async () => {
    const results = await Promise.allSettled([
      persistirYConciliar(id(1), [invoice], "request-a"),
      persistirYConciliar(id(2), [invoice], "request-b"),
    ]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toHaveLength(1);
    const [stored] = await db.select().from(cfdiRecibidos);
    expect(stored.matchedSupplierId).toBe(stored.companyId === id(1) ? id(11) : id(12));
  });

  it("oculta nombres de contrapartes ajenas en referencias históricas cruzadas", async () => {
    await db.execute(sql`INSERT INTO payees (id,company_id,name) VALUES (${id(21)},${id(2)},'Payee B')`);
    await db.execute(sql`INSERT INTO purchase_orders (id,company_id,po_number) VALUES (${id(31)},${id(2)},'OC-B')`);
    await db.execute(sql`INSERT INTO operating_expenses (id,company_id,description) VALUES (${id(41)},${id(2)},'Gasto B')`);
    await persistirYConciliar(id(1), [invoice]);
    await db.update(cfdiRecibidos).set({ matchedSupplierId: id(12), matchedPayeeId: id(21), matchedPurchaseOrderId: id(31), matchedExpenseId: id(41) }).where(eq(cfdiRecibidos.invoiceUuid, invoice.uuid));
    const { items } = await listarRecibidos(id(1));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ proveedorNombre: null, payeeNombre: null, poNumber: null, gastoDescripcion: null });
  });
});
