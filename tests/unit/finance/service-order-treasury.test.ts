import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { db } from "@/lib/db";
import { getAccountsPayable } from "@/lib/services/accounts-payable-service";
import { uploadServiceOrderCfdi } from "@/lib/services/service-order-cfdi-service";
import { aplicaEspejoDocumento } from "@/lib/services/payment-run-settlement";
import { puedeAgendar } from "@/lib/treasury/scheduling-policy";
import { classifyHistoricalInvoice } from "@/lib/services/invoice-classification-service";

vi.mock("@/lib/db", () => ({ db: { select: vi.fn(), insert: vi.fn(), update: vi.fn(), transaction: vi.fn(), query: {} } }));
vi.mock("@/lib/db/tenant-context", () => ({
  setTenantContext: vi.fn(async () => {}),
  withCompanyContext: (_ctx: unknown, work: Parameters<typeof db.transaction>[0]) => db.transaction(work),
}));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1), branchId = id(2), payeeId = id(3), spId = id(4);
const closedSoId = id(10), pendingSoId = id(11);
const tables = [
  schema.companies,
  schema.branches,
  schema.users,
  schema.payees,
  schema.payeeBankAccounts,
  schema.suppliers,
  schema.supplierBankAccounts,
  schema.serviceProviders,
  schema.serviceOrders,
  schema.invoices,
  schema.operatingExpenses,
  schema.recurringContracts,
  schema.recurringPayables,
];

const cfdiXml = (uuid: string, total = "3480.00", subtotal = "3000.00", iva = "480.00") => `<cfdi:Comprobante
  xmlns:cfdi="http://www.sat.gob.mx/cfd/4"
  xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
  Version="4.0" Serie="OS" Folio="0001" Fecha="2026-11-29T10:00:00"
  Sello="SELLO_DEMO" TipoDeComprobante="I" SubTotal="${subtotal}" Total="${total}" Moneda="MXN">
  <cfdi:Emisor Rfc="KIJ010101AAA" Nombre="KERNEL INDUSTRIA JUGUETERA"/>
  <cfdi:Receptor Rfc="URE010101BBB" Nombre="UNIVERSIDAD ROBOTICA"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="72101500" Cantidad="1" ClaveUnidad="E48" Descripcion="Mantenimiento preventivo" ValorUnitario="${subtotal}" Importe="${subtotal}" ObjetoImp="02">
      <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Base="${subtotal}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${iva}"/></cfdi:Traslados></cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="${iva}">
    <cfdi:Traslados><cfdi:Traslado Base="${subtotal}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${iva}"/></cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital Version="1.1" UUID="${uuid}" FechaTimbrado="2026-11-29T10:05:00" RfcProvCertif="SAT970701NN3" NoCertificadoSAT="00001000000504465028" SelloCFD="SELLO_DEMO" SelloSAT="SELLO_SAT"/></cfdi:Complemento>
</cfdi:Comprobante>`;

let pg: PGlite;
let connection: ReturnType<typeof drizzle>;

beforeAll(async () => {
  pg = new PGlite();
  connection = drizzle(pg);
  for (const table of tables) {
    const config = getTableConfig(table as PgTable);
    const columns = config.columns.map(c => {
      const raw = c.getSQLType();
      const type = /^(uuid|text|integer|bigint|boolean|jsonb|date|timestamp|numeric|varchar|real|double)/.test(raw) ? raw : "text";
      return `"${c.name}" ${type}`;
    });
    await pg.exec(`create table "${config.name}" (${columns.join(", ")})`);
    await pg.exec(`alter table "${config.name}" alter column "id" set default gen_random_uuid()`);
  }
  await pg.exec("alter table invoices alter column destination set default 'UNCLASSIFIED'");
  await pg.exec("alter table invoices alter column payment_status set default 'PENDING'");
  await pg.exec("alter table invoices alter column currency set default 'MXN'");
  vi.mocked(db.select).mockImplementation(connection.select.bind(connection) as typeof db.select);
  vi.mocked(db.insert).mockImplementation(connection.insert.bind(connection) as typeof db.insert);
  vi.mocked(db.update).mockImplementation(connection.update.bind(connection) as typeof db.update);
  vi.mocked(db.transaction).mockImplementation(connection.transaction.bind(connection) as typeof db.transaction);
}, 30000);

afterAll(async () => { await pg?.close(); });

beforeEach(async () => {
  for (const table of tables) await pg.exec(`delete from "${getTableConfig(table as PgTable).name}"`);
  await connection.insert(schema.companies).values({ id: companyId, name: "Empresa", taxId: "URE010101BBB" } as never);
  await connection.insert(schema.branches).values({ id: branchId, companyId, name: "Condesa", active: true } as never);
  await connection.insert(schema.payees).values({ id: payeeId, companyId, name: "KERNEL INDUSTRIA JUGUETERA", taxId: "KIJ010101AAA", active: true } as never);
  await connection.insert(schema.payeeBankAccounts).values({
    id: id(20), companyId, payeeId, clabe: "enc", clabeLast4: "1234", clabeFingerprint: "fp",
    bankCode: "012", bankName: "BBVA", accountHolderName: "KERNEL", status: "VERIFIED", active: true, registeredBy: "actor",
  } as never);
  await connection.insert(schema.serviceProviders).values({
    id: spId, companyId, name: "KERNEL INDUSTRIA JUGUETERA", taxId: "KIJ010101AAA", payeeId, services: [], createdBy: "actor",
  } as never);
  await connection.insert(schema.serviceOrders).values([
    { id: closedSoId, companyId, branchId, folio: "OS-COND-2026-0001", type: "PREVENTIVO", status: "CLOSED", serviceProviderId: spId, amount: 348000, createdBy: "actor" },
    { id: pendingSoId, companyId, branchId, folio: "OS-COND-2026-0002", type: "PREVENTIVO", status: "PENDING_CONFORMITY", serviceProviderId: spId, amount: 348000, createdBy: "actor" },
  ] as never);
});

describe("Opción A: circuito dedicado SERVICE_ORDER en facturas, CxP y Tesorería", () => {
  it("sube CFDI directamente a la OS con destination SERVICE_ORDER y nunca lo duplica en compras", async () => {
    const uploaded = await uploadServiceOrderCfdi(
      { userId: "actor", companyId, role: "ADMIN" },
      { serviceOrderId: closedSoId, xml: cfdiXml("11111111-1111-4111-8111-111111111111") },
    );

    expect(uploaded).toMatchObject({ serviceOrderId: closedSoId, payeeId, totalCents: 348000 });
    const [inv] = await connection.select().from(schema.invoices);
    expect(inv).toMatchObject({
      destination: "SERVICE_ORDER",
      serviceOrderId: closedSoId,
      payeeId,
      purchaseOrderId: null,
      receivingReportId: null,
      classifiedBy: "actor",
      classificationSource: "CAPTURE",
    });

    const ap = await getAccountsPayable({ companyId });
    expect(ap.items).toHaveLength(1);
    expect(ap.items[0]).toMatchObject({
      id: closedSoId,
      source: "SERVICE_ORDER",
      folio: "OS-COND-2026-0001",
      payeeId,
      amountCents: 348000,
      bankAccountStatus: "VERIFIED",
      canPay: true,
      blockedReason: null,
    });
  });

  it("muestra en CxP una OS PENDING_CONFORMITY con factura, pero bloquea su pago hasta cerrar conformidad", async () => {
    await uploadServiceOrderCfdi(
      { userId: "actor", companyId, role: "ADMIN" },
      { serviceOrderId: pendingSoId, xml: cfdiXml("22222222-2222-4222-8222-222222222222") },
    );

    const ap = await getAccountsPayable({ companyId });
    expect(ap.items).toHaveLength(1);
    expect(ap.items[0]).toMatchObject({
      id: pendingSoId,
      source: "SERVICE_ORDER",
      canPay: false,
    });
    expect(ap.items[0].blockedReason).toMatch(/conformidad/i);
  });

  it("aplica reglas puras de liquidación, agendado y clasificación histórica para SERVICE_ORDER", () => {
    expect(aplicaEspejoDocumento("SERVICE_ORDER")).toBe(true);
    expect(puedeAgendar("SERVICE_ORDER", { estadoDocumento: "PAID" }).permitido).toBe(false);
    expect(puedeAgendar("SERVICE_ORDER", { estadoDocumento: "PENDING" }).permitido).toBe(true);

    const decision = classifyHistoricalInvoice({
      id: id(99), uuid: "UUID-HIST", fecha: "2026-11-29", total: 350000, currency: "MXN",
      destination: "UNCLASSIFIED", branchId, supplierId: null, payeeId,
      purchaseOrderId: null, receivingReportId: null, recurringContractId: null, serviceOrderId: closedSoId,
      paymentStatus: "PENDING", supplierCompanyId: null, supplierPayeeId: null,
      expenseCount: 0, expensePayeeId: null, expenseBranchId: null, expenseAmount: null,
    }, companyId);
    expect(decision).toMatchObject({ outcome: "PROPOSAL", proposedDestination: "SERVICE_ORDER", payeeId });
  });

  it("la migración 0184 se aplica limpiamente, reclasifica facturas OS y bloquea cruces", async () => {
    const migPg = new PGlite();
    try {
      await migPg.exec(`
        CREATE TYPE payment_run_item_type AS ENUM ('INVOICE','PAYROLL','TAXES','PETTY_CASH_REIMBURSEMENT','OTHER','OPERATING_EXPENSE');
        CREATE TABLE companies (id uuid PRIMARY KEY);
        CREATE TABLE users (id text PRIMARY KEY, company_id uuid NOT NULL, created_at timestamp DEFAULT now());
        CREATE TABLE branches (id uuid PRIMARY KEY, company_id uuid NOT NULL);
        CREATE TABLE payees (id uuid PRIMARY KEY, company_id uuid NOT NULL, name text NOT NULL, tax_id text);
        CREATE TABLE suppliers (id uuid PRIMARY KEY, company_id uuid NOT NULL, payee_id uuid);
        CREATE TABLE service_providers (id uuid PRIMARY KEY, company_id uuid NOT NULL, name text NOT NULL, tax_id text);
        CREATE TABLE service_orders (id uuid PRIMARY KEY, company_id uuid NOT NULL, branch_id uuid NOT NULL);
        CREATE TABLE recurring_contracts (id uuid PRIMARY KEY, company_id uuid NOT NULL, supplier_id uuid NOT NULL);
        CREATE TABLE invoices (
          id uuid PRIMARY KEY, company_id uuid NOT NULL, branch_id uuid, supplier_id uuid, payee_id uuid,
          purchase_order_id uuid, receiving_report_id uuid, service_order_id uuid,
          currency text NOT NULL DEFAULT 'MXN', total integer NOT NULL,
          destination text NOT NULL DEFAULT 'UNCLASSIFIED',
          classified_at timestamptz, classified_by text, classification_reason text, classification_source text,
          updated_at timestamp DEFAULT now()
        );
        CREATE TABLE operating_expenses (
          id uuid PRIMARY KEY, company_id uuid NOT NULL, branch_id uuid, payee_id uuid, invoice_id uuid, amount integer NOT NULL
        );
        INSERT INTO companies VALUES ('${companyId}');
        INSERT INTO users VALUES ('actor', '${companyId}');
        INSERT INTO branches VALUES ('${branchId}', '${companyId}');
        INSERT INTO payees VALUES ('${payeeId}', '${companyId}', 'KERNEL INDUSTRIA JUGUETERA', 'KIJ010101AAA');
        INSERT INTO service_providers VALUES ('${spId}', '${companyId}', 'KERNEL INDUSTRIA JUGUETERA', 'KIJ010101AAA');
        INSERT INTO service_orders VALUES ('${closedSoId}', '${companyId}', '${branchId}');
        INSERT INTO invoices (id, company_id, branch_id, payee_id, service_order_id, total, destination, classified_at, classified_by, classification_reason, classification_source)
        VALUES ('${id(50)}', '${companyId}', '${branchId}', '${payeeId}', '${closedSoId}', 348000, 'OPERATING_EXPENSE', now(), 'actor', 'Factura OS legacy', 'CAPTURE');
      `);

      const sqlMigration = readFileSync("drizzle/0184_service_order_invoices_and_treasury.sql", "utf8");
      await migPg.exec(sqlMigration);

      const invRow = (await migPg.query(`SELECT destination FROM invoices WHERE id = '${id(50)}'`)).rows[0] as { destination: string };
      expect(invRow.destination).toBe("SERVICE_ORDER");

      const spRow = (await migPg.query(`SELECT payee_id FROM service_providers WHERE id = '${spId}'`)).rows[0] as { payee_id: string };
      expect(spRow.payee_id).toBe(payeeId);

      // El constraint impide marcar como OPERATING_EXPENSE una factura que tiene service_order_id.
      await expect(
        migPg.exec(`UPDATE invoices SET destination = 'OPERATING_EXPENSE' WHERE id = '${id(50)}'`),
      ).rejects.toThrow();
    } finally {
      await migPg.close();
    }
  // Incluye otro arranque de Postgres y DDL real; no es una prueba pura de 10 s.
  }, 60_000);
});
