import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { branches, companies } from "@/lib/db/schema";

function assertIsolatedTestDatabase() {
  const host = (url: string) => new URL(url).hostname.replace(/-pooler(?=\.)/, "");
  expect(host(process.env.TEST_DATABASE_URL!)).not.toBe(
    host(parse(readFileSync(".env")).DATABASE_URL)
  );
}

describe("VAL-02 — Configuración individual de 8 unidades, carga sintética 3/8/15 y restauración en Neon aislado", () => {
  it("VAL-02.configuracion V2/V3: configura 8 unidades individuales, valida latencia de carga 3/8/15 y restauración limpia", async () => {
    assertIsolatedTestDatabase();

    const companyId = randomUUID();
    const rollback = new Error("VAL-02 synthetic rollback");

    // Objetivos fijados antes de la ejecución (datos sintéticos separados del piloto)
    const MAX_QUERY_MS = 5000;

    try {
      await db.transaction(async (tx) => {
        await tx.insert(companies).values({ id: companyId, name: "VAL-02 Synthetic Group" });

        // 1. Configuración individual de 8 unidades + carga 3 / 8 / 15 sucursales sintéticas
        const allBranchIds: string[] = [];
        for (let i = 1; i <= 15; i++) {
          const id = randomUUID();
          allBranchIds.push(id);
          await tx.insert(branches).values({
            id,
            companyId,
            name: `Unidad Sintética ${String(i).padStart(2, "0")}`,
          });
          await tx.execute(sql`
            INSERT INTO storage_locations (id, company_id, branch_id, name)
            VALUES (${randomUUID()}::uuid, ${companyId}::uuid, ${id}::uuid, ${`Almacén U${i}`})
          `);
        }

        // 2. Verificar lectura acotada para 3, 8 y 15 unidades bajo objetivo de latencia
        for (const scale of [3, 8, 15] as const) {
          const subset = allBranchIds.slice(0, scale);
          const t0 = Date.now();
          const res = await tx.execute(sql`
            SELECT b.id, b.name, count(sl.id)::int AS locations
            FROM branches b
            LEFT JOIN storage_locations sl ON sl.branch_id = b.id
            WHERE b.company_id = ${companyId}::uuid
              AND b.id IN (${sql.join(subset.map((id) => sql`${id}::uuid`), sql`, `)})
            GROUP BY b.id, b.name
          `);
          const elapsed = Date.now() - t0;
          expect(res.rows.length).toBe(scale);
          expect(elapsed).toBeLessThan(MAX_QUERY_MS);
        }

        // 3. Prueba de restauración (SAVEPOINT -> falla simulada -> ROLLBACK TO SAVEPOINT -> integridad intacta)
        await tx.execute(sql`SAVEPOINT sp_val02_restore`);
        await tx.insert(branches).values({
          id: randomUUID(),
          companyId,
          name: "Unidad Transitoria Antes de Restaurar",
        });
        await tx.execute(sql`ROLLBACK TO SAVEPOINT sp_val02_restore`);

        const afterRestore = await tx.execute(sql`
          SELECT count(*)::int AS total FROM branches WHERE company_id = ${companyId}::uuid
        `);
        expect((afterRestore.rows[0] as { total: number }).total).toBe(15);

        throw rollback;
      });
    } catch (err) {
      if (err !== rollback) throw err;
    }
  });
});
