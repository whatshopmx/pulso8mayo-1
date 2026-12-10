import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { withSalesWriterTransaction } from "@/lib/db/sales-runtime";
import { createSalesRuntimeDatabase } from "./helpers/sales-runtime-database";

let fixture: Awaited<ReturnType<typeof createSalesRuntimeDatabase>> | undefined;
let pool: Pool | undefined;
let runtime: ReturnType<typeof drizzle<typeof schema>>;
const companyA = randomUUID(), companyB = randomUUID();
const branchA1 = randomUUID(), branchA2 = randomUUID(), branchB = randomUUID();
const locationA1 = randomUUID(), locationA2 = randomUUID(), locationB = randomUUID();

beforeAll(async () => {
  fixture = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
  await fixture.owner.transaction(async tx => {
    for (const statement of readFileSync("drizzle/0181_sec05_nomina_inventario_rls.sql", "utf8").split("--> statement-breakpoint")) {
      if (statement.trim()) await tx.execute(sql.raw(statement.replaceAll("pulso_app", fixture!.roleName)));
    }
    await tx.insert(schema.companies).values([{ id: companyA, name: "CF03 A" }, { id: companyB, name: "CF03 B" }]);
    // Seed the historical 0158 contract explicitly: the current ORM insert
    // also emits columns added by later migrations (for example branch_type).
    await tx.execute(sql`INSERT INTO branches (id, company_id, name) VALUES
      (${branchA1}::uuid, ${companyA}::uuid, 'CF03 A1'),
      (${branchA2}::uuid, ${companyA}::uuid, 'CF03 A2'),
      (${branchB}::uuid, ${companyB}::uuid, 'CF03 B')`);
    await tx.execute(sql`INSERT INTO storage_locations (id, company_id, branch_id, name) VALUES
      (${locationA1}::uuid, ${companyA}::uuid, ${branchA1}::uuid, 'CF03 A1'),
      (${locationA2}::uuid, ${companyA}::uuid, ${branchA2}::uuid, 'CF03 A2'),
      (${locationB}::uuid, ${companyB}::uuid, ${branchB}::uuid, 'CF03 B')`);
  });
  pool = new Pool({ connectionString: fixture.runtimeUrl, max: 1, connectionTimeoutMillis: 10_000 });
  pool.on("error", () => console.error("[cf03] isolated runtime pool error"));
  runtime = drizzle(pool, { schema });
}, 180_000);

afterAll(async () => {
  try { await pool?.end(); }
  finally { await fixture?.close(); }
}, 90_000);

describe("CF-03: LOGIN independiente y contexto transaccional sobre 0181 real", () => {
  it("rechaza la URI duena en el escritor especializado sin ejecutar el callback ni fallback", async () => {
    vi.stubEnv("DATABASE_URL", fixture!.ownerUrl);
    vi.stubEnv("SALES_RUNTIME_DATABASE_URL", fixture!.ownerUrl);
    const callback = vi.fn();
    try {
      await expect(withSalesWriterTransaction(callback)).rejects.toThrow("No se pudo habilitar el registro de ventas");
      expect(callback).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); }
  });

  it("el rol runtime no tiene bypass, propiedad, membresias ni capacidad de elevarse", async () => {
    const role = await runtime.execute(sql`SELECT current_user, session_user, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
      FROM pg_roles WHERE rolname=current_user`);
    expect(role.rows[0]).toMatchObject({ current_user: fixture!.roleName, session_user: fixture!.roleName,
      rolbypassrls: false, rolsuper: false, rolcreaterole: false, rolcreatedb: false });
    const memberships = await runtime.execute(sql`SELECT 1 FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user)`);
    expect(memberships.rows).toHaveLength(0);
    const owned = await runtime.execute(sql`SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace=n.oid
      WHERE n.nspname='public' AND pg_get_userbyid(c.relowner)=current_user`);
    expect(owned.rows).toHaveLength(0);
    await expect(pool!.query('SET ROLE neondb_owner')).rejects.toMatchObject({ code: "42501" });
  });

  it("falla cerrado sin contexto y limita empresa y sucursal con el helper real", async () => {
    expect((await runtime.execute(sql`SELECT id FROM storage_locations`)).rows).toHaveLength(0);
    const allA = await withCompanyContext({ companyId: companyA }, tx => tx.execute(sql`SELECT id FROM storage_locations`), runtime);
    expect(allA.rows.map(row => row.id).sort()).toEqual([locationA1, locationA2].sort());
    const a1 = await withCompanyContext({ companyId: companyA, branchId: branchA1 }, tx => tx.execute(sql`SELECT id FROM storage_locations`), runtime);
    expect(a1.rows.map(row => row.id)).toEqual([locationA1]);
    const b = await withCompanyContext({ companyId: companyB, branchId: branchB }, tx => tx.execute(sql`SELECT id FROM storage_locations`), runtime);
    expect(b.rows.map(row => row.id)).toEqual([locationB]);
  });

  it("confirma escritura propia durable y rechaza insercion en otra sucursal o empresa", async () => {
    const ownLocation = randomUUID();
    await withCompanyContext({ companyId: companyA, branchId: branchA1 }, tx =>
      tx.execute(sql`INSERT INTO storage_locations (id, company_id, branch_id, name)
        VALUES (${ownLocation}::uuid, ${companyA}::uuid, ${branchA1}::uuid, 'CF03 committed')`), runtime);
    const committed = await fixture!.owner.execute(sql`SELECT name FROM storage_locations WHERE id=${ownLocation}::uuid`);
    expect(committed.rows).toEqual([{ name: "CF03 committed" }]);

    for (const target of [{ companyId: companyA, branchId: branchA2 }, { companyId: companyB, branchId: branchB }]) {
      await expect(withCompanyContext({ companyId: companyA, branchId: branchA1 }, tx =>
        tx.execute(sql`INSERT INTO storage_locations (id, company_id, branch_id, name)
          VALUES (${randomUUID()}::uuid, ${target.companyId}::uuid, ${target.branchId}::uuid, 'CF03 rejected')`), runtime))
        .rejects.toMatchObject({ cause: { code: "42501" } });
    }
    const rejected = await fixture!.owner.execute(sql`SELECT id FROM storage_locations WHERE name='CF03 rejected'`);
    expect(rejected.rows).toHaveLength(0);
  });

  it("no actualiza ni borra filas fuera de alcance aunque conozca sus IDs", async () => {
    await withCompanyContext({ companyId: companyA, branchId: branchA1 }, async tx => {
      const changed = await tx.execute(sql`UPDATE storage_locations SET name='CF03 forbidden'
        WHERE id IN (${locationA2}::uuid, ${locationB}::uuid) RETURNING id`);
      const deleted = await tx.execute(sql`DELETE FROM storage_locations
        WHERE id IN (${locationA2}::uuid, ${locationB}::uuid) RETURNING id`);
      expect(changed.rows).toHaveLength(0);
      expect(deleted.rows).toHaveLength(0);
    }, runtime);
    const rows = await fixture!.owner.execute(sql`SELECT name FROM storage_locations
      WHERE id IN (${locationA2}::uuid, ${locationB}::uuid) ORDER BY name`);
    expect(rows.rows).toEqual([{ name: "CF03 A2" }, { name: "CF03 B" }]);
  });

  it("limpia contexto tras commit y rollback en la misma conexion fisica del pool", async () => {
    const scope = { companyId: companyA, branchId: branchA1 };
    const first = await withCompanyContext(scope, tx => tx.execute(sql`SELECT pg_backend_pid() AS pid`), runtime);
    const transient = randomUUID(), rollback = new Error("CF03 rollback oracle");
    await expect(withCompanyContext(scope, async tx => {
      await tx.execute(sql`INSERT INTO storage_locations (id, company_id, branch_id, name)
        VALUES (${transient}::uuid, ${companyA}::uuid, ${branchA1}::uuid, 'CF03 rollback')`);
      throw rollback;
    }, runtime)).rejects.toBe(rollback);
    const context = await runtime.execute(sql`SELECT pg_backend_pid() AS pid,
      NULLIF(current_setting('app.current_company_id', true), '') AS company,
      NULLIF(current_setting('app.current_branch_id', true), '') AS branch`);
    expect(context.rows[0]).toEqual({ pid: first.rows[0].pid, company: null, branch: null });
    expect((await runtime.execute(sql`SELECT id FROM storage_locations`)).rows).toHaveLength(0);
    expect((await fixture!.owner.execute(sql`SELECT id FROM storage_locations WHERE id=${transient}::uuid`)).rows).toHaveLength(0);
    const companyOnly = await withCompanyContext({ companyId: companyA }, tx =>
      tx.execute(sql`SELECT id FROM storage_locations WHERE id=${locationA2}::uuid`), runtime);
    expect(companyOnly.rows).toEqual([{ id: locationA2 }]);
  });
});
