import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/lib/db/schema";
import { withCompanyContext } from "@/lib/db/tenant-context";
import { sweepCompanyExceptionSla } from "@/lib/services/exception-sla-job-service";
import { createSalesRuntimeDatabase } from "./helpers/sales-runtime-database";

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

let fixture: Awaited<ReturnType<typeof createSalesRuntimeDatabase>> | undefined;
let runtimePool: Pool | undefined;
let runtime: ReturnType<typeof drizzle<typeof schema>>;
let adminPool: Pool | undefined;

const lateRoleName = `rc13_late_role_${randomUUID().replaceAll("-", "")}`;
const latePassword = randomUUID();
let lateRoleCreated = false;

const companyA = randomUUID();
const companyB = randomUUID();
const branchA1 = randomUUID();
const branchA2 = randomUUID();
const branchB = randomUUID();
const excA1 = randomUUID();
const excA2 = randomUUID();
const excB1 = randomUUID();

const controlledNow = new Date("2026-12-15T18:00:00.000Z");
const overdueAt = new Date("2026-12-15T16:00:00.000Z");

beforeAll(async () => {
  fixture = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });

  const maintenanceUrl = new URL(fixture.ownerUrl);
  maintenanceUrl.pathname = "/postgres";
  adminPool = new Pool({ connectionString: maintenanceUrl.toString(), max: 1, connectionTimeoutMillis: 10_000 });
  adminPool.on("error", () => console.error("[rc13] administrative pool error"));

  const exc01Rls = readFileSync("drizzle/0152_exc01_exceptions_rls.sql", "utf8");
  const sec05Rls = readFileSync("drizzle/0181_sec05_nomina_inventario_rls.sql", "utf8");

  await fixture.owner.transaction(async tx => {
    // 1. Aplica 0152 apuntando a un rol que TODAVIA no existe para probar la trampa IF EXISTS.
    for (const statement of exc01Rls.split("--> statement-breakpoint")) {
      if (statement.trim()) await tx.execute(sql.raw(statement.replaceAll("pulso_app", lateRoleName)));
    }
    // 2. Aplica 0152 y 0181 para el rol runtime que SI existe en pg_roles.
    for (const statement of exc01Rls.split("--> statement-breakpoint")) {
      if (statement.trim()) await tx.execute(sql.raw(statement.replaceAll("pulso_app", fixture!.roleName)));
    }
    for (const statement of sec05Rls.split("--> statement-breakpoint")) {
      if (statement.trim()) await tx.execute(sql.raw(statement.replaceAll("pulso_app", fixture!.roleName)));
    }

    await tx.insert(schema.companies).values([
      { id: companyA, name: "RC13 Company A" },
      { id: companyB, name: "RC13 Company B" },
    ]);
    await tx.execute(sql`INSERT INTO branches (id, company_id, name) VALUES
      (${branchA1}::uuid, ${companyA}::uuid, 'RC13 A1'),
      (${branchA2}::uuid, ${companyA}::uuid, 'RC13 A2'),
      (${branchB}::uuid, ${companyB}::uuid, 'RC13 B')`);

    await tx.insert(schema.exceptions).values([
      {
        id: excA1,
        companyId: companyA,
        branchId: branchA1,
        domain: "inventario",
        qsrCategory: "ABASTO",
        severity: "high",
        status: "OPEN",
        subjectType: "stock_count",
        subjectId: randomUUID(),
        reason: "RC13 overdue A1",
        slaDueAt: overdueAt,
      },
      {
        id: excA2,
        companyId: companyA,
        branchId: branchA2,
        domain: "inventario",
        qsrCategory: "ABASTO",
        severity: "critical",
        status: "OPEN",
        subjectType: "stock_count",
        subjectId: randomUUID(),
        reason: "RC13 overdue A2",
        slaDueAt: overdueAt,
      },
      {
        id: excB1,
        companyId: companyB,
        branchId: branchB,
        domain: "inventario",
        qsrCategory: "ABASTO",
        severity: "high",
        status: "OPEN",
        subjectType: "stock_count",
        subjectId: randomUUID(),
        reason: "RC13 overdue B1",
        slaDueAt: overdueAt,
      },
    ]);
  });

  // Crea el rol tardio DESPUES de correr 0152 para demostrar que IF EXISTS no otorgo grants.
  await adminPool.query(
    `CREATE ROLE ${quote(lateRoleName)} LOGIN PASSWORD '${latePassword}' NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB`,
  );
  lateRoleCreated = true;

  runtimePool = new Pool({ connectionString: fixture.runtimeUrl, max: 1, connectionTimeoutMillis: 10_000 });
  runtimePool.on("error", () => console.error("[rc13] isolated runtime pool error"));
  runtime = drizzle(runtimePool, { schema });
}, 180_000);

afterAll(async () => {
  try {
    await runtimePool?.end();
    if (lateRoleCreated) {
      if (!/^rc13_late_role_[a-f0-9]{32}$/.test(lateRoleName)) throw new Error("Unsafe RC-13 role cleanup target");
      await adminPool?.query(`DROP ROLE ${quote(lateRoleName)}`);
      lateRoleCreated = false;
    }
  } finally {
    try { await adminPool?.end(); }
    finally { await fixture?.close(); }
  }
}, 90_000);

describe("RC-13: Pool compartido, jobs durables e inventario efectivo de grants", () => {
  it("reutiliza una sola conexion fisica sin filtrar contexto entre empresas tras commit y rollback", async () => {
    const pidA = (await withCompanyContext({ companyId: companyA, branchId: branchA1 }, async tx => {
      const rows = await tx.execute<{ id: string }>(sql`SELECT id FROM exceptions ORDER BY id`);
      expect(rows.rows.map(r => r.id).sort()).toEqual([excA1, excA2].sort());
      return (await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)).rows[0].pid;
    }, runtime));

    // Transaccion que falla y hace rollback para Empresa A
    const crash = new Error("RC13 simulated request failure");
    await expect(withCompanyContext({ companyId: companyA, branchId: branchA2 }, async tx => {
      await tx.execute(sql`UPDATE exceptions SET reason = 'should rollback' WHERE id = ${excA1}::uuid`);
      throw crash;
    }, runtime)).rejects.toBe(crash);

    // Misma conexion fisica inmediatamente despues: sin contexto debe fallar cerrado
    const bare = await runtime.execute<{ pid: number; company: string | null; branch: string | null }>(sql`
      SELECT pg_backend_pid() AS pid,
        NULLIF(current_setting('app.current_company_id', true), '') AS company,
        NULLIF(current_setting('app.current_branch_id', true), '') AS branch
    `);
    expect(bare.rows[0]).toEqual({ pid: pidA, company: null, branch: null });
    expect((await runtime.execute(sql`SELECT id FROM exceptions`)).rows).toHaveLength(0);

    // Empresa B en la misma conexion fisica ve solo su excepcion y no la de A
    const pidB = await withCompanyContext({ companyId: companyB, branchId: branchB }, async tx => {
      const rows = await tx.execute<{ id: string }>(sql`SELECT id FROM exceptions`);
      expect(rows.rows.map(r => r.id)).toEqual([excB1]);
      return (await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)).rows[0].pid;
    }, runtime);
    expect(pidB).toBe(pidA);

    // Verifica que el rollback no muto la fila de A
    const a1 = await fixture!.owner.select({ reason: schema.exceptions.reason }).from(schema.exceptions).where(eq(schema.exceptions.id, excA1));
    expect(a1[0].reason).toBe("RC13 overdue A1");
  });

  it("job durable de SLA exige contexto tenant explicito, recupera ante fallo y conserva idempotencia sin notificaciones reales", async () => {
    // Sin contexto tenant, el job sobre runtime NOBYPASSRLS escanea 0 filas (fail-closed)
    const withoutContext = await sweepCompanyExceptionSla({
      companyId: companyA,
      now: controlledNow,
      executor: runtime,
    });
    expect(withoutContext.scanned).toBe(0);
    expect(withoutContext.escalated).toBe(0);

    // Simulador de step.run (memoizacion por stepId, sin notificaciones externas reales)
    const memo = new Map<string, unknown>();
    const runStep = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
      if (memo.has(id)) return memo.get(id) as T;
      const value = await fn();
      memo.set(id, value);
      return value;
    };

    // Intento 1: fallo transitorio a mitad del lote de Empresa A -> rollback completo en la transaccion
    const transientCrash = new Error("RC13 worker crash after first item");
    await expect(
      runStep(`sla-sweep-${companyA}`, () =>
        withCompanyContext({ companyId: companyA }, tx =>
          sweepCompanyExceptionSla({
            companyId: companyA,
            now: controlledNow,
            executor: tx,
            abortOnHookError: true,
            onEscalated: () => { throw transientCrash; },
          }),
        runtime),
      ),
    ).rejects.toBe(transientCrash);
    expect(memo.has(`sla-sweep-${companyA}`)).toBe(false);

    // Tras rollback, ninguna excepcion de A ni B quedo escalada
    const afterCrash = await fixture!.owner.select({ id: schema.exceptions.id, status: schema.exceptions.status }).from(schema.exceptions);
    expect(afterCrash.every(r => r.status === "OPEN")).toBe(true);

    // Intento 2 (reintento): escala exactamente las 2 vencidas de Empresa A; Empresa B sigue OPEN
    const notificationsSuppressed: string[] = [];
    const attempt2 = await runStep(`sla-sweep-${companyA}`, () =>
      withCompanyContext({ companyId: companyA }, tx =>
        sweepCompanyExceptionSla({
          companyId: companyA,
          now: controlledNow,
          executor: tx,
          onEscalated: row => { notificationsSuppressed.push(row.id); },
        }),
      runtime),
    );
    expect(attempt2.escalated).toBe(2);
    expect(attempt2.escalatedIds.sort()).toEqual([excA1, excA2].sort());
    expect(notificationsSuppressed.sort()).toEqual([excA1, excA2].sort());

    const bStatusAfterA = await fixture!.owner.select({ status: schema.exceptions.status }).from(schema.exceptions).where(eq(schema.exceptions.id, excB1));
    expect(bStatusAfterA[0].status).toBe("OPEN");

    // Intento 3 (re-ejecucion directa sin memo): idempotente, 0 duplicados
    const repeatA = await withCompanyContext({ companyId: companyA }, tx =>
      sweepCompanyExceptionSla({ companyId: companyA, now: controlledNow, executor: tx }),
    runtime);
    expect(repeatA.scanned).toBe(0);
    expect(repeatA.escalated).toBe(0);

    // Paso independiente de Empresa B: escala solo B
    const runB = await runStep(`sla-sweep-${companyB}`, () =>
      withCompanyContext({ companyId: companyB }, tx =>
        sweepCompanyExceptionSla({ companyId: companyB, now: controlledNow, executor: tx }),
      runtime),
    );
    expect(runB.escalated).toBe(1);
    expect(runB.escalatedIds).toEqual([excB1]);
  });

  it("prueba que IF EXISTS historico no acredita grants y construye inventario efectivo por dominio", async () => {
    // 1. El rol creado despues de 0152 tiene 0 grants en catalogo y falla con 42501
    const lateGrants = await fixture!.owner.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.role_table_grants
      WHERE grantee = ${lateRoleName} AND table_schema = 'public'
    `);
    expect(lateGrants.rows).toHaveLength(0);

    const lateUrl = new URL(fixture!.ownerUrl);
    lateUrl.username = lateRoleName;
    lateUrl.password = latePassword;
    const latePool = new Pool({ connectionString: lateUrl.toString(), max: 1, connectionTimeoutMillis: 10_000 });
    try {
      await expect(latePool.query("SELECT id FROM public.exceptions")).rejects.toMatchObject({ code: "42501" });
    } finally {
      await latePool.end();
    }

    // 2. Inventario efectivo por dominio desde catalogo real (grants + relrowsecurity)
    const catalog = await fixture!.owner.execute<{
      table_name: string;
      rls_enabled: boolean;
      privileges: string;
    }>(sql`
      SELECT
        g.table_name,
        c.relrowsecurity AS rls_enabled,
        string_agg(DISTINCT g.privilege_type, ',' ORDER BY g.privilege_type) AS privileges
      FROM information_schema.role_table_grants g
      JOIN pg_class c ON c.relname = g.table_name
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = g.table_schema
      WHERE g.grantee = ${fixture!.roleName}
        AND g.table_schema = 'public'
      GROUP BY g.table_name, c.relrowsecurity
      ORDER BY g.table_name
    `);

    const byTable = new Map(catalog.rows.map(r => [r.table_name, r]));

    // Dominio excepciones (0152)
    expect(byTable.get("exceptions")).toEqual({
      table_name: "exceptions",
      rls_enabled: true,
      privileges: "DELETE,INSERT,SELECT,UPDATE",
    });

    // Dominio inventario (0181)
    expect(byTable.get("storage_locations")).toEqual({
      table_name: "storage_locations",
      rls_enabled: true,
      privileges: "DELETE,INSERT,SELECT,UPDATE",
    });

    // Ninguna tabla concedida carece de RLS habilitado y ninguna tabla ajena (companies) recibe DML
    expect(catalog.rows.length).toBeGreaterThanOrEqual(2);
    expect(catalog.rows.every(r => r.rls_enabled === true)).toBe(true);
    expect(byTable.has("companies")).toBe(false);
  });
});
