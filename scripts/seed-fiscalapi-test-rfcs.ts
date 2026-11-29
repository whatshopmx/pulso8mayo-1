// Sincroniza RFCs y Razones Sociales oficiales del catálogo de pruebas del SAT
// para FiscalAPI (https://docs.fiscalapi.com/testing-data) en la empresa,
// proveedores (OC), prestadores de servicio (OS), contrapartes de gastos (GO)
// y facturas demo, para que cada documento pueda timbrar con su propio CSD.
//
//   npx tsx scripts/seed-fiscalapi-test-rfcs.ts
//
// Reglas:
//   - Receptor (empresa): `URE180429TM6` (UNIVERSIDAD ROBOTICA ESPAÑOLA) — nunca
//     se asigna a un emisor para evitar auto-facturación rechazada por el SAT.
//   - Cada proveedor/prestador/payee recibe un RFC + Razón Social único del
//     catálogo `lib/fiscal/sat-test-data.ts`.
//   - Idempotente: correrlo dos veces deja la BD sin cambios.

import "dotenv/config";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  cfdiRecibidos,
  companies,
  invoices,
  payees,
  serviceProviders,
  suppliers,
} from "@/lib/db/schema";
import { DEFAULT_TEST_RECIPIENT } from "@/lib/fiscal/fiscalapi";
import {
  resolveTestPerson,
  SAT_TEST_FISICAS,
  SAT_TEST_MORALES,
  type SatTestPerson,
} from "@/lib/fiscal/sat-test-data";

function pad(s: string, n: number) {
  return s.padEnd(n);
}

async function main() {
  const [company] = await db.select().from(companies).limit(1);
  if (!company) {
    console.error("✗ No hay empresas en la BD. Corre pnpm seed --reset primero.");
    process.exit(1);
  }

  // 1. Empresa receptora (evita colisión con emisores)
  const recipient = DEFAULT_TEST_RECIPIENT;
  if (company.taxId !== recipient.tin || company.name !== recipient.legalName) {
    await db
      .update(companies)
      .set({ taxId: recipient.tin, name: recipient.legalName })
      .where(eq(companies.id, company.id));
  }
  console.log(`\nEmpresa receptora: ${recipient.tin} · ${recipient.legalName}`);

  // Pool de emisores (excluyendo el RFC receptor)
  const usados = new Set<string>([recipient.tin]);

  const takeNext = (pool: SatTestPerson[]): SatTestPerson | undefined => {
    while (pool.length > 0) {
      const next = pool.shift()!;
      if (!usados.has(next.tin)) {
        usados.add(next.tin);
        return next;
      }
    }
    return undefined;
  };

  const moralesPool = SAT_TEST_MORALES.filter((p) => p.tin !== recipient.tin);
  const fisicasPool = [...SAT_TEST_FISICAS];

  // 2. Proveedores (Órdenes de Compra - OC)
  const proveedores = await db
    .select({ id: suppliers.id, name: suppliers.name, taxId: suppliers.taxId, payeeId: suppliers.payeeId })
    .from(suppliers)
    .where(eq(suppliers.companyId, company.id));

  for (const p of proveedores) {
    const m = resolveTestPerson(p.taxId);
    if (m && m.tin !== recipient.tin) usados.add(m.tin);
  }

  console.log("\n── Proveedores (OC) ─────────────────────────────────────────────────────");
  console.log(`${pad("Anterior", 34)}${pad("RFC FiscalAPI", 15)}Razón Social Oficial`);
  let provActualizados = 0;
  const supplierById = new Map<string, SatTestPerson>();
  const payeePersonById = new Map<string, SatTestPerson>();

  for (const prov of proveedores) {
    let person = resolveTestPerson(prov.taxId);
    if (!person || person.tin === recipient.tin) {
      person = takeNext(moralesPool) ?? takeNext(fisicasPool) ?? null;
    }
    if (!person) continue;
    supplierById.set(prov.id, person);
    if (prov.payeeId) payeePersonById.set(prov.payeeId, person);

    if (prov.taxId !== person.tin || prov.name !== person.legalName) {
      await db
        .update(suppliers)
        .set({ taxId: person.tin, name: person.legalName, updatedAt: new Date() })
        .where(eq(suppliers.id, prov.id));
      provActualizados++;
    }
    console.log(`${pad(prov.name.slice(0, 32), 34)}${pad(person.tin, 15)}${person.legalName}`);
  }

  // 3. Prestadores de Servicios (Órdenes de Servicio - OS)
  const prestadores = await db
    .select({ id: serviceProviders.id, name: serviceProviders.name, taxId: serviceProviders.taxId })
    .from(serviceProviders)
    .where(eq(serviceProviders.companyId, company.id));

  for (const sp of prestadores) {
    const m = resolveTestPerson(sp.taxId);
    if (m && m.tin !== recipient.tin) usados.add(m.tin);
  }

  console.log("\n── Prestadores de Servicios (OS) ────────────────────────────────────────");
  let spActualizados = 0;
  const spPersonByOldName = new Map<string, SatTestPerson>();
  for (const sp of prestadores) {
    let person = resolveTestPerson(sp.taxId);
    if (!person || person.tin === recipient.tin) {
      person = takeNext(moralesPool) ?? takeNext(fisicasPool) ?? null;
    }
    if (!person) continue;
    spPersonByOldName.set(sp.name, person);

    if (sp.taxId !== person.tin || sp.name !== person.legalName) {
      await db
        .update(serviceProviders)
        .set({
          taxId: person.tin,
          name: person.legalName,
          businessName: person.legalName,
          updatedAt: new Date(),
        })
        .where(eq(serviceProviders.id, sp.id));
      spActualizados++;
    }
    console.log(`${pad(sp.name.slice(0, 32), 34)}${pad(person.tin, 15)}${person.legalName}`);
  }

  // 4. Contrapartes de Gastos Operativos (GO / Payees)
  const contrapartes = await db
    .select({ id: payees.id, name: payees.name, taxId: payees.taxId })
    .from(payees)
    .where(eq(payees.companyId, company.id));

  for (const p of contrapartes) {
    const m = resolveTestPerson(p.taxId);
    if (m && m.tin !== recipient.tin) usados.add(m.tin);
  }

  console.log("\n── Contrapartes / Gastos Operativos (GO) ────────────────────────────────");
  let payeesActualizados = 0;
  for (const payee of contrapartes) {
    let person =
      payeePersonById.get(payee.id) ??
      spPersonByOldName.get(payee.name) ??
      resolveTestPerson(payee.taxId);

    if (!person || person.tin === recipient.tin) {
      // Arrendamiento o servicios personales → persona física; corporativos → moral
      const preferFisica = /arrend|inmob|renta/i.test(payee.name);
      person = preferFisica
        ? (takeNext(fisicasPool) ?? takeNext(moralesPool) ?? null)
        : (takeNext(moralesPool) ?? takeNext(fisicasPool) ?? null);
    }
    if (!person) continue;

    if (payee.taxId !== person.tin || payee.name !== person.legalName) {
      await db
        .update(payees)
        .set({ taxId: person.tin, name: person.legalName, updatedAt: new Date() })
        .where(eq(payees.id, payee.id));
      payeesActualizados++;
    }
    console.log(`${pad(payee.name.slice(0, 32), 34)}${pad(person.tin, 15)}${person.legalName}`);
  }

  // 5. Sincronizar emisor/receptor en facturas y CFDI recibidos demo
  const invs = await db
    .select({ id: invoices.id, supplierId: invoices.supplierId, uuid: invoices.uuid })
    .from(invoices)
    .where(eq(invoices.companyId, company.id));

  let invActualizadas = 0;
  for (const inv of invs) {
    const issuer = (inv.supplierId ? supplierById.get(inv.supplierId) : undefined) ?? SAT_TEST_MORALES[1];
    await db
      .update(invoices)
      .set({
        rfcEmisor: issuer.tin,
        nombreEmisor: issuer.legalName,
        rfcReceptor: recipient.tin,
        nombreReceptor: recipient.legalName,
      })
      .where(eq(invoices.id, inv.id));
    if (inv.uuid) {
      await db
        .update(cfdiRecibidos)
        .set({
          issuerTin: issuer.tin,
          issuerName: issuer.legalName,
          recipientTin: recipient.tin,
        })
        .where(eq(cfdiRecibidos.invoiceUuid, inv.uuid));
    }
    invActualizadas++;
  }

  console.log(
    `\n✓ Actualizados: ${provActualizados} proveedores (OC), ${spActualizados} prestadores (OS), ` +
      `${payeesActualizados} contrapartes (GO/payees) y ${invActualizadas} facturas con datos de prueba FiscalAPI/SAT.\n`
  );
  process.exit(0);
}

main().catch((error) => {
  console.error(`✗ Error fatal: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
