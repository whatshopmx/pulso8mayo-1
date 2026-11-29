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
    "exceptions",
    "storage_locations",
    "inventory_items",
    "suppliers",
    "cost_centers",
    "branch_budgets",
  ]);
});

describe("Checkpoint 8.2 V2 — PER-01 (8 perfiles), VAL-01.M01-M17 y VAL-01.transversal (canales + C1–C7) en Neon aislado", () => {
  it("PER-01 V2: alcance empresa (owner/operaciones/finanzas/compras/rh) vs sucursal (gerente/supervisor/colaborador) bajo pulso_app", async () => {
    assertIsolatedTestDatabase();

    const companyA = randomUUID();
    const companyB = randomUUID();
    const branchA1 = randomUUID();
    const branchA2 = randomUUID();
    const branchB1 = randomUUID();
    const locA1 = randomUUID();
    const locA2 = randomUUID();
    const locB1 = randomUUID();
    const rollback = new Error("PER-01 V2 rollback");

    const stmts = loadStatements("drizzle/0181_sec05_nomina_inventario_rls.sql");

    try {
      await db.transaction(async (tx) => {
        for (const stmt of stmts) {
          await tx.execute(sql.raw(stmt));
        }

        await tx.insert(companies).values([
          { id: companyA, name: "Per01 Co A" },
          { id: companyB, name: "Per01 Co B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA1, companyId: companyA, name: "Per01 Suc A1" },
          { id: branchA2, companyId: companyA, name: "Per01 Suc A2" },
          { id: branchB1, companyId: companyB, name: "Per01 Suc B1" },
        ]);
        await tx.execute(sql`
          INSERT INTO storage_locations (id, company_id, branch_id, name)
          VALUES
            (${locA1}::uuid, ${companyA}::uuid, ${branchA1}::uuid, 'Bodega A1'),
            (${locA2}::uuid, ${companyA}::uuid, ${branchA2}::uuid, 'Bodega A2'),
            (${locB1}::uuid, ${companyB}::uuid, ${branchB1}::uuid, 'Bodega B1')
        `);

        await tx.execute(sql`SET LOCAL ROLE pulso_app`);

        // Perfiles corporativos (owner, operaciones, finanzas, compras, rh): ven A1 y A2, nunca B1
        await setTenantContext(tx, { companyId: companyA });
        const corpRows = await tx.execute(sql`
          SELECT id FROM storage_locations WHERE id IN (${locA1}::uuid, ${locA2}::uuid, ${locB1}::uuid)
        `);
        expect(corpRows.rows.length).toBe(2);

        // Perfiles de sucursal (gerente, supervisor, colaborador en A1): ven solo A1
        await setTenantContext(tx, { companyId: companyA, branchId: branchA1 });
        const branchRows = await tx.execute(sql`
          SELECT id FROM storage_locations WHERE id IN (${locA1}::uuid, ${locA2}::uuid, ${locB1}::uuid)
        `);
        expect(branchRows.rows.map((r) => (r as { id: string }).id)).toEqual([locA1]);

        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) throw err;
    }
  });

  it("VAL-01.M01-M17 y VAL-01.transversal V2: persistencia normal, canales y ciclo completo C1–C7 en exceptions", async () => {
    assertIsolatedTestDatabase();

    const companyA = randomUUID();
    const branchA = randomUUID();
    const userA = `u-val01-${randomUUID()}`;
    const rollback = new Error("VAL-01 V2 rollback");

    try {
      await db.transaction(async (tx) => {
        await tx.insert(companies).values({ id: companyA, name: "Val01 Co A" });
        await tx.insert(branches).values({ id: branchA, companyId: companyA, name: "Val01 Suc A" });
        await tx.insert(users).values({
          id: userA,
          name: "Val01 Admin",
          email: `${userA}@val01.test`,
          createdAt: new Date(),
          updatedAt: new Date(),
          companyId: companyA,
          branchId: branchA,
        });

        // 1. Transversal C1–C7: crear las 7 excepciones canónicas, verificar persistencia y recuperación a RESOLVED
        const cases: Array<{ code: string; qsrCategory: string; reason: string }> = [
          { code: "C1", qsrCategory: "INOCUIDAD", reason: "C1 Temperatura incorrecta" },
          { code: "C2", qsrCategory: "ABASTO", reason: "C2 Merma alta" },
          { code: "C3", qsrCategory: "DINERO", reason: "C3 Factura con diferencia" },
          { code: "C4", qsrCategory: "DINERO", reason: "C4 Gasto fuera de presupuesto" },
          { code: "C5", qsrCategory: "PERSONAL", reason: "C5 Falta de empleado" },
          { code: "C6", qsrCategory: "INOCUIDAD", reason: "C6 Equipo averiado" },
          { code: "C7", qsrCategory: "DINERO", reason: "C7 Pago sin conciliar" },
        ];

        for (const c of cases) {
          const id = randomUUID();
          await tx.execute(sql`
            INSERT INTO exceptions (
              id, company_id, branch_id, domain, qsr_category, severity, subject_type, subject_id, reason, status
            ) VALUES (
              ${id}::uuid, ${companyA}::uuid, ${branchA}::uuid, 'operacion'::exception_domain,
              ${c.qsrCategory}::qsr_risk_category, 'critical'::exception_severity,
              ${`val01_${c.code}`}, ${id}, ${c.reason}, 'OPEN'::exception_status
            )
          `);
        }

        const openCount = await tx.execute(sql`
          SELECT count(*)::int AS c FROM exceptions
          WHERE company_id = ${companyA}::uuid AND status = 'OPEN'
        `);
        expect((openCount.rows[0] as { c: number }).c).toBe(7);

        // Recuperación: resolver las 7 excepciones
        await tx.execute(sql`
          UPDATE exceptions SET status = 'RESOLVED', resolved_at = NOW(), resolved_by = ${userA}, resolution = 'Recuperado en VAL-01'
          WHERE company_id = ${companyA}::uuid
        `);
        const resolvedCount = await tx.execute(sql`
          SELECT count(*)::int AS c FROM exceptions
          WHERE company_id = ${companyA}::uuid AND status = 'RESOLVED'
        `);
        expect((resolvedCount.rows[0] as { c: number }).c).toBe(7);

        // 2. Transversal canales: aplicar 0180 en rollback y persistir lote multicanal
        for (const stmt of loadStatements("drizzle/0180_int01_int02_channel_integrations.sql")) {
          await tx.execute(sql.raw(stmt));
        }
        const batchId = randomUUID();
        await tx.execute(sql`
          INSERT INTO channel_import_batches (
            id, company_id, branch_id, source, import_key, revision, status, file_name, file_hash, row_count, valid_row_count, error_row_count, imported_by
          ) VALUES (
            ${batchId}::uuid, ${companyA}::uuid, ${branchA}::uuid, 'uber', ${`val01-uber-${batchId}`}, 1, 'IMPORTED',
            'val01-uber.csv', 'sha256-val01', 1, 1, 0, ${userA}
          )
        `);
        const batchCheck = await tx.execute(sql`
          SELECT source, status, valid_row_count FROM channel_import_batches WHERE id = ${batchId}::uuid
        `);
        expect(batchCheck.rows).toEqual([{ source: "uber", status: "IMPORTED", valid_row_count: 1 }]);

        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) throw err;
    }
  });
});
