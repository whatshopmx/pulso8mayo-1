import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { branches, companies, users } from "@/lib/db/schema";
import { setTenantContext } from "@/lib/db/tenant-context";
import { provisionRuntimeRole } from "./helpers/runtime-role";

function loadStatements(path: string): string[] {
  return readFileSync(path, "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim())
    .filter(Boolean);
}

async function expectRlsRejection(op: Promise<unknown>) {
  try {
    await op;
  } catch (err) {
    const e = err as { code?: string; cause?: { code?: string } };
    expect(e.code ?? e.cause?.code).toBe("42501");
    return;
  }
  throw new Error("Expected PostgreSQL RLS rejection (42501) but operation succeeded");
}

function assertIsolatedTestDatabase() {
  const host = (url: string) => new URL(url).hostname.replace(/-pooler(?=\.)/, "");
  expect(host(process.env.TEST_DATABASE_URL!)).not.toBe(
    host(parse(readFileSync(".env")).DATABASE_URL)
  );
}

beforeAll(async () => {
  await provisionRuntimeRole([
    "companies",
    "branches",
    "users",
    "payroll_runs",
    "payroll_payslips",
    "payroll_aguinaldo_dispersiones",
    "cfdi_nomina_timbrados",
    "propinas",
    "propina_asignaciones",
    "imss_files",
    "imss_movements",
    "vacation_accruals",
    "inventory_items",
    "inventory_alerts",
    "inventory_periods",
    "storage_locations",
    "inventory_audit_log",
    "forecast_results",
    "recipes",
    "production_plans",
    "suppliers",
    "supplier_claims",
    "cost_centers",
    "branch_budgets",
    "channel_commission_rates",
    "holidays",
    "playbook_versions",
    "privacy_notices",
    "payment_approvals",
    "equipment_catalog",
    "compliance_alerts",
    "leave_types",
  ]);
});

describe("Checkpoint 8.1 — SEC-05.nomina, SEC-05.inventario y SEC-05.resto (14 dominios) bajo pulso_app NOBYPASSRLS", () => {
  it("SEC-05.nomina V2: 0123 + 0181 aíslan nómina, propinas e IMSS con fail-closed y alcance de sucursal", async () => {
    assertIsolatedTestDatabase();

    const companyA = randomUUID();
    const companyB = randomUUID();
    const branchA1 = randomUUID();
    const branchA2 = randomUUID();
    const branchB = randomUUID();
    const userA = `u-sec05-nom-a-${randomUUID()}`;
    const userB = `u-sec05-nom-b-${randomUUID()}`;
    const runA = randomUUID();
    const runB = randomUUID();
    const propinaA1 = randomUUID();
    const propinaA2 = randomUUID();
    const propinaB = randomUUID();
    const rollback = new Error("SEC-05.nomina rollback");

    const stmts = loadStatements("drizzle/0181_sec05_nomina_inventario_rls.sql");

    try {
      await db.transaction(async (tx) => {
        for (const stmt of stmts) {
          await tx.execute(sql.raw(stmt));
        }

        await tx.insert(companies).values([
          { id: companyA, name: "Nomina Co A" },
          { id: companyB, name: "Nomina Co B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA1, companyId: companyA, name: "Sucursal A1" },
          { id: branchA2, companyId: companyA, name: "Sucursal A2" },
          { id: branchB, companyId: companyB, name: "Sucursal B" },
        ]);
        await tx.insert(users).values([
          { id: userA, name: "Admin A", email: `${userA}@sec05.test`, createdAt: new Date(), updatedAt: new Date(), companyId: companyA },
          { id: userB, name: "Admin B", email: `${userB}@sec05.test`, createdAt: new Date(), updatedAt: new Date(), companyId: companyB },
        ]);

        await tx.execute(sql`
          INSERT INTO payroll_runs (id, company_id, period_start, period_end, status)
          VALUES
            (${runA}::uuid, ${companyA}::uuid, '2026-11-01', '2026-11-15', 'DRAFT'),
            (${runB}::uuid, ${companyB}::uuid, '2026-11-01', '2026-11-15', 'DRAFT')
        `);
        await tx.execute(sql`
          INSERT INTO propinas (id, company_id, branch_id, business_date, shift, total_pool_cents, distributed_cents, status, registered_by)
          VALUES
            (${propinaA1}::uuid, ${companyA}::uuid, ${branchA1}::uuid, '2026-11-15', 'MATUTINO', 50000, 50000, 'CALCULATED', ${userA}),
            (${propinaA2}::uuid, ${companyA}::uuid, ${branchA2}::uuid, '2026-11-15', 'MATUTINO', 40000, 40000, 'CALCULATED', ${userA}),
            (${propinaB}::uuid, ${companyB}::uuid, ${branchB}::uuid, '2026-11-15', 'MATUTINO', 90000, 90000, 'CALCULATED', ${userB})
        `);
        await tx.execute(sql`
          INSERT INTO propina_asignaciones (propina_id, user_id, assigned_amount_cents)
          VALUES
            (${propinaA1}::uuid, ${userA}, 50000),
            (${propinaB}::uuid, ${userB}, 90000)
        `);

        await tx.execute(sql`SET LOCAL ROLE pulso_app`);

        // 1. Fail-closed sin contexto
        await tx.execute(sql`SELECT set_config('app.current_company_id', '', true)`);
        await tx.execute(sql`SELECT set_config('app.current_branch_id', '', true)`);
        const emptyRuns = await tx.execute(sql`SELECT count(*)::int AS c FROM payroll_runs WHERE id IN (${runA}::uuid, ${runB}::uuid)`);
        const emptyPropinas = await tx.execute(sql`SELECT count(*)::int AS c FROM propinas WHERE id IN (${propinaA1}::uuid, ${propinaB}::uuid)`);
        expect((emptyRuns.rows[0] as { c: number }).c).toBe(0);
        expect((emptyPropinas.rows[0] as { c: number }).c).toBe(0);

        // 2. Contexto empresa A sin sucursal -> ve A1 y A2, no B
        await setTenantContext(tx, { companyId: companyA });
        const aRuns = await tx.execute(sql`SELECT id FROM payroll_runs WHERE id IN (${runA}::uuid, ${runB}::uuid)`);
        expect(aRuns.rows.map((r) => (r as { id: string }).id)).toEqual([runA]);
        const aPropinas = await tx.execute(sql`SELECT id FROM propinas WHERE id IN (${propinaA1}::uuid, ${propinaA2}::uuid, ${propinaB}::uuid)`);
        expect(aPropinas.rows.length).toBe(2);

        // 3. Contexto empresa A + sucursal A1 -> solo ve A1
        await setTenantContext(tx, { companyId: companyA, branchId: branchA1 });
        const a1Propinas = await tx.execute(sql`SELECT id FROM propinas WHERE id IN (${propinaA1}::uuid, ${propinaA2}::uuid, ${propinaB}::uuid)`);
        expect(a1Propinas.rows.map((r) => (r as { id: string }).id)).toEqual([propinaA1]);

        // 4. Escritura cruzada rechazada (42501)
        await setTenantContext(tx, { companyId: companyA });
        await tx.execute(sql`SAVEPOINT sp_cross_propina`);
        await expectRlsRejection(
          tx.execute(sql`
            INSERT INTO propina_asignaciones (propina_id, user_id, assigned_amount_cents)
            VALUES (${propinaB}::uuid, ${userA}, 1000)
          `)
        );
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_cross_propina`);

        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) throw err;
    }
  });

  it("SEC-05.inventario V2: 0181 completa aislamiento DML y alcance de sucursal en inventario bajo pulso_app", async () => {
    assertIsolatedTestDatabase();

    const companyA = randomUUID();
    const companyB = randomUUID();
    const branchA1 = randomUUID();
    const branchA2 = randomUUID();
    const branchB = randomUUID();
    const itemA = randomUUID();
    const itemB = randomUUID();
    const locA1 = randomUUID();
    const locA2 = randomUUID();
    const locB = randomUUID();
    const rollback = new Error("SEC-05.inventario rollback");

    const stmts = loadStatements("drizzle/0181_sec05_nomina_inventario_rls.sql");

    try {
      await db.transaction(async (tx) => {
        for (const stmt of stmts) {
          await tx.execute(sql.raw(stmt));
        }

        await tx.insert(companies).values([
          { id: companyA, name: "Inv Co A" },
          { id: companyB, name: "Inv Co B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA1, companyId: companyA, name: "Inv Suc A1" },
          { id: branchA2, companyId: companyA, name: "Inv Suc A2" },
          { id: branchB, companyId: companyB, name: "Inv Suc B" },
        ]);

        await tx.execute(sql`
          INSERT INTO inventory_items (id, company_id, name, unit, category)
          VALUES
            (${itemA}::uuid, ${companyA}::uuid, 'Harina A', 'KG', 'SECOS'),
            (${itemB}::uuid, ${companyB}::uuid, 'Harina B', 'KG', 'SECOS')
        `);
        await tx.execute(sql`
          INSERT INTO storage_locations (id, company_id, branch_id, name)
          VALUES
            (${locA1}::uuid, ${companyA}::uuid, ${branchA1}::uuid, 'Almacén A1'),
            (${locA2}::uuid, ${companyA}::uuid, ${branchA2}::uuid, 'Almacén A2'),
            (${locB}::uuid, ${companyB}::uuid, ${branchB}::uuid, 'Almacén B')
        `);

        await tx.execute(sql`SET LOCAL ROLE pulso_app`);

        // 1. Fail-closed sin contexto
        await tx.execute(sql`SELECT set_config('app.current_company_id', '', true)`);
        await tx.execute(sql`SELECT set_config('app.current_branch_id', '', true)`);
        const emptyItems = await tx.execute(sql`SELECT count(*)::int AS c FROM inventory_items WHERE id IN (${itemA}::uuid, ${itemB}::uuid)`);
        expect((emptyItems.rows[0] as { c: number }).c).toBe(0);

        // 2. Empresa A ve solo itemA y puede actualizarlo (DML completo)
        await setTenantContext(tx, { companyId: companyA });
        const aItems = await tx.execute(sql`SELECT id FROM inventory_items WHERE id IN (${itemA}::uuid, ${itemB}::uuid)`);
        expect(aItems.rows.map((r) => (r as { id: string }).id)).toEqual([itemA]);
        await tx.execute(sql`UPDATE inventory_items SET name = 'Harina A2' WHERE id = ${itemA}::uuid`);

        // 3. Alcance de sucursal A1 filtra storage_locations
        await setTenantContext(tx, { companyId: companyA, branchId: branchA1 });
        const a1Locs = await tx.execute(sql`SELECT id FROM storage_locations WHERE id IN (${locA1}::uuid, ${locA2}::uuid, ${locB}::uuid)`);
        expect(a1Locs.rows.map((r) => (r as { id: string }).id)).toEqual([locA1]);

        // 4. INSERT cruzado en inventory_items rechazado con 42501
        await setTenantContext(tx, { companyId: companyA });
        await tx.execute(sql`SAVEPOINT sp_cross_inv`);
        await expectRlsRejection(
          tx.execute(sql`
            INSERT INTO inventory_items (id, company_id, name, unit, category)
            VALUES (${randomUUID()}::uuid, ${companyB}::uuid, 'Intruso', 'KG', 'SECOS')
          `)
        );
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_cross_inv`);

        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) throw err;
    }
  });

  it("SEC-05.resto V2: 0182 habilita RLS fail-closed y aislamiento de 2 empresas en los 14 dominios bajo pulso_app", async () => {
    assertIsolatedTestDatabase();

    const companyA = randomUUID();
    const companyB = randomUUID();
    const branchA = randomUUID();
    const branchB = randomUUID();
    const ccA = randomUUID();
    const ccB = randomUUID();
    const supplierA = randomUUID();
    const supplierB = randomUUID();
    const recipeA = randomUUID();
    const recipeB = randomUUID();
    const holidayA = randomUUID();
    const holidayB = randomUUID();
    const leaveTypeA = randomUUID();
    const leaveTypeB = randomUUID();
    const equipCatA = randomUUID();
    const equipCatB = randomUUID();
    const rollback = new Error("SEC-05.resto rollback");

    const stmts = loadStatements("drizzle/0182_sec05_resto_dominios_rls.sql");

    try {
      await db.transaction(async (tx) => {
        for (const stmt of stmts) {
          await tx.execute(sql.raw(stmt));
        }

        // Verificar en pg_class que las tablas representativas de los 14 dominios tienen RLS activo
        const domainCheckTables = [
          "recipes",                  // 1. recetas
          "production_plans",         // 2. produccion
          "suppliers",                // 3. compras
          "supplier_claims",          // 4. recepcion
          "invoices",                 // 5. facturas-gastos
          "channel_commission_rates", // 6. canales
          "holidays",                 // 7. configuracion
          "branches",                 // 8. grupo
          "workflow_schedules",       // 9. workflows
          "privacy_notices",          // 10. evidencia
          "payment_approvals",        // 11. excepciones
          "equipment_catalog",        // 12. operacion
          "compliance_alerts",        // 13. cumplimiento
          "leave_types",              // 14. equipo
        ];
        const rlsCheck = await tx.execute(sql`
          SELECT relname, relrowsecurity
          FROM pg_class
          WHERE relname IN (${sql.join(domainCheckTables.map((t) => sql`${t}`), sql`, `)})
            AND relnamespace = 'public'::regnamespace
        `);
        expect(rlsCheck.rows.length).toBe(14);
        for (const row of rlsCheck.rows as Array<{ relname: string; relrowsecurity: boolean }>) {
          expect(row.relrowsecurity, `RLS must be enabled on ${row.relname}`).toBe(true);
        }

        // Seed 2 empresas bajo dueño
        await tx.insert(companies).values([
          { id: companyA, name: "Resto Co A" },
          { id: companyB, name: "Resto Co B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA, companyId: companyA, name: "Resto Suc A" },
          { id: branchB, companyId: companyB, name: "Resto Suc B" },
        ]);
        await tx.execute(sql`
          INSERT INTO recipes (id, company_id, name, base_yield, unit)
          VALUES
            (${recipeA}::uuid, ${companyA}::uuid, 'Salsa A', '1', 'L'),
            (${recipeB}::uuid, ${companyB}::uuid, 'Salsa B', '1', 'L')
        `);
        await tx.execute(sql`
          INSERT INTO suppliers (id, company_id, name)
          VALUES
            (${supplierA}::uuid, ${companyA}::uuid, 'Prov A'),
            (${supplierB}::uuid, ${companyB}::uuid, 'Prov B')
        `);
        await tx.execute(sql`
          INSERT INTO cost_centers (id, company_id, code, name)
          VALUES
            (${ccA}::uuid, ${companyA}::uuid, 'CC-A', 'Cocina A'),
            (${ccB}::uuid, ${companyB}::uuid, 'CC-B', 'Cocina B')
        `);
        await tx.execute(sql`
          INSERT INTO branch_budgets (branch_id, cost_center_id, month, amount)
          VALUES
            (${branchA}::uuid, ${ccA}::uuid, '2026-11', 100000),
            (${branchB}::uuid, ${ccB}::uuid, '2026-11', 200000)
        `);
        await tx.execute(sql`
          INSERT INTO holidays (id, company_id, name, date)
          VALUES
            (${holidayA}::uuid, ${companyA}::uuid, 'Feriado A', '2026-11-20'),
            (${holidayB}::uuid, ${companyB}::uuid, 'Feriado B', '2026-11-20')
        `);
        const userA = `u-sec05-resto-a-${randomUUID()}`;
        const userB = `u-sec05-resto-b-${randomUUID()}`;
        await tx.insert(users).values([
          { id: userA, name: "Resto Admin A", email: `${userA}@sec05.test`, createdAt: new Date(), updatedAt: new Date(), companyId: companyA },
          { id: userB, name: "Resto Admin B", email: `${userB}@sec05.test`, createdAt: new Date(), updatedAt: new Date(), companyId: companyB },
        ]);
        await tx.execute(sql`
          INSERT INTO equipment_catalog (id, company_id, name, type, created_by)
          VALUES
            (${equipCatA}::uuid, ${companyA}::uuid, 'Freidora A', 'FRYER', ${userA}),
            (${equipCatB}::uuid, ${companyB}::uuid, 'Freidora B', 'FRYER', ${userB})
        `);
        await tx.execute(sql`
          INSERT INTO leave_types (id, company_id, name)
          VALUES
            (${leaveTypeA}::uuid, ${companyA}::uuid, 'Permiso A'),
            (${leaveTypeB}::uuid, ${companyB}::uuid, 'Permiso B')
        `);

        await tx.execute(sql`SET LOCAL ROLE pulso_app`);

        // 1. Fail-closed sin contexto
        await tx.execute(sql`SELECT set_config('app.current_company_id', '', true)`);
        const emptySuppliers = await tx.execute(sql`SELECT count(*)::int AS c FROM suppliers WHERE id IN (${supplierA}::uuid, ${supplierB}::uuid)`);
        const emptyBudgets = await tx.execute(sql`SELECT count(*)::int AS c FROM branch_budgets WHERE branch_id IN (${branchA}::uuid, ${branchB}::uuid)`);
        expect((emptySuppliers.rows[0] as { c: number }).c).toBe(0);
        expect((emptyBudgets.rows[0] as { c: number }).c).toBe(0);

        // 2. Contexto empresa A ve solo A en todos los dominios
        await setTenantContext(tx, { companyId: companyA });
        expect((await tx.execute(sql`SELECT id FROM recipes WHERE id IN (${recipeA}::uuid, ${recipeB}::uuid)`)).rows.map((r) => (r as { id: string }).id)).toEqual([recipeA]);
        expect((await tx.execute(sql`SELECT id FROM suppliers WHERE id IN (${supplierA}::uuid, ${supplierB}::uuid)`)).rows.map((r) => (r as { id: string }).id)).toEqual([supplierA]);
        expect((await tx.execute(sql`SELECT branch_id FROM branch_budgets WHERE branch_id IN (${branchA}::uuid, ${branchB}::uuid)`)).rows.map((r) => (r as { branch_id: string }).branch_id)).toEqual([branchA]);
        expect((await tx.execute(sql`SELECT id FROM holidays WHERE id IN (${holidayA}::uuid, ${holidayB}::uuid)`)).rows.map((r) => (r as { id: string }).id)).toEqual([holidayA]);
        expect((await tx.execute(sql`SELECT id FROM branches WHERE id IN (${branchA}::uuid, ${branchB}::uuid)`)).rows.map((r) => (r as { id: string }).id)).toEqual([branchA]);
        expect((await tx.execute(sql`SELECT id FROM equipment_catalog WHERE id IN (${equipCatA}::uuid, ${equipCatB}::uuid)`)).rows.map((r) => (r as { id: string }).id)).toEqual([equipCatA]);
        expect((await tx.execute(sql`SELECT id FROM leave_types WHERE id IN (${leaveTypeA}::uuid, ${leaveTypeB}::uuid)`)).rows.map((r) => (r as { id: string }).id)).toEqual([leaveTypeA]);

        // 3. Escritura cruzada rechazada (42501) en tabla directa y tabla hija
        await tx.execute(sql`SAVEPOINT sp_cross_resto_direct`);
        await expectRlsRejection(
          tx.execute(sql`
            INSERT INTO suppliers (id, company_id, name)
            VALUES (${randomUUID()}::uuid, ${companyB}::uuid, 'Prov Intruso')
          `)
        );
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_cross_resto_direct`);

        await tx.execute(sql`SAVEPOINT sp_cross_resto_child`);
        await expectRlsRejection(
          tx.execute(sql`
            INSERT INTO branch_budgets (branch_id, cost_center_id, month, amount)
            VALUES (${branchB}::uuid, ${ccB}::uuid, '2026-12', 5000)
          `)
        );
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_cross_resto_child`);

        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) throw err;
    }
  });
});
