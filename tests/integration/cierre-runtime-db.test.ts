import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "@neondatabase/serverless";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { hashPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/neon-serverless";
import { eq, sql } from "drizzle-orm";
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

describe("RC-12: Acceso inicial Better Auth con runtime minimo sin DML global", () => {
  const authRoleName = `rc12_auth_role_${randomUUID().replaceAll("-", "")}`;
  const authPassword = randomUUID();
  const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;

  let authPool: Pool | undefined;
  let authRuntime: ReturnType<typeof drizzle<typeof schema>>;
  let authAdminPool: Pool | undefined;
  let authRoleCreated = false;

  const actorA = {
    id: randomUUID(),
    accountId: randomUUID(),
    companyId: companyA,
    email: `rc12-a-${randomUUID()}@example.invalid`,
    password: `Synthetic-${randomUUID()}`,
  };
  const actorB = {
    id: randomUUID(),
    accountId: randomUUID(),
    companyId: companyB,
    email: `rc12-b-${randomUUID()}@example.invalid`,
    password: `Synthetic-${randomUUID()}`,
  };

  function createIsolatedAuth() {
    return betterAuth({
      baseURL: "http://127.0.0.1:3000",
      secret: "rc12-isolated-runtime-auth-secret-32chars!",
      database: drizzleAdapter(authRuntime, {
        provider: "pg",
        schema: {
          user: schema.users,
          session: schema.sessions,
          account: schema.account,
          verification: schema.verifications,
        },
      }),
      emailAndPassword: { enabled: true },
      user: {
        additionalFields: {
          companyId: { type: "string", required: false },
          branchId: { type: "string", required: false },
          role: { type: "string", required: false },
          phone: { type: "string", required: false },
        },
      },
    });
  }

  function extractCookieHeader(response: Response): string {
    const setCookies = response.headers.getSetCookie?.() ?? [];
    if (setCookies.length > 0) {
      return setCookies.map(c => c.split(";")[0]).join("; ");
    }
    const fallback = response.headers.get("set-cookie");
    return fallback ? fallback.split(";")[0] : "";
  }

  beforeAll(async () => {
    const maintenanceUrl = new URL(fixture!.ownerUrl);
    maintenanceUrl.pathname = "/postgres";
    authAdminPool = new Pool({ connectionString: maintenanceUrl.toString(), max: 1, connectionTimeoutMillis: 10_000 });
    authAdminPool.on("error", () => console.error("[rc12] administrative pool error"));

    await authAdminPool.query(
      `CREATE ROLE ${quote(authRoleName)} LOGIN PASSWORD '${authPassword}' NOBYPASSRLS NOSUPERUSER NOCREATEROLE NOCREATEDB`,
    );
    authRoleCreated = true;

    const [hashA, hashB] = await Promise.all([hashPassword(actorA.password), hashPassword(actorB.password)]);
    const now = new Date();

    await fixture!.owner.transaction(async tx => {
      // RLS fail-closed en branches (mismo contrato que 0182_sec05_resto_dominios_rls.sql)
      await tx.execute(sql`ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY`);
      await tx.execute(sql`DROP POLICY IF EXISTS "sec05_branches_tenant_isolation" ON public.branches`);
      await tx.execute(sql`
        CREATE POLICY "sec05_branches_tenant_isolation" ON public.branches
        USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
        WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
      `);

      // Privilegios minimos para acceso inicial Better Auth + lectura RLS de branches (sin DML global)
      await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${quote(authRoleName)}`));
      await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE ON public.users, public.account TO ${quote(authRoleName)}`));
      await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions, public.verifications TO ${quote(authRoleName)}`));
      await tx.execute(sql.raw(`GRANT SELECT ON public.branches TO ${quote(authRoleName)}`));

      await tx.insert(schema.users).values([
        { id: actorA.id, companyId: actorA.companyId, role: "ADMIN", email: actorA.email, name: "RC12 Admin A", emailVerified: true, createdAt: now, updatedAt: now },
        { id: actorB.id, companyId: actorB.companyId, role: "ADMIN", email: actorB.email, name: "RC12 Admin B", emailVerified: true, createdAt: now, updatedAt: now },
      ]);
      await tx.insert(schema.account).values([
        { id: actorA.accountId, userId: actorA.id, accountId: actorA.id, providerId: "credential", password: hashA, createdAt: now, updatedAt: now },
        { id: actorB.accountId, userId: actorB.id, accountId: actorB.id, providerId: "credential", password: hashB, createdAt: now, updatedAt: now },
      ]);
    });

    const authUrl = new URL(fixture!.ownerUrl);
    authUrl.username = authRoleName;
    authUrl.password = authPassword;
    authPool = new Pool({ connectionString: authUrl.toString(), max: 1, connectionTimeoutMillis: 10_000 });
    authPool.on("error", () => console.error("[rc12] isolated auth runtime pool error"));
    authRuntime = drizzle(authPool, { schema });
  }, 120_000);

  afterAll(async () => {
    try {
      await authPool?.end();
      if (authRoleCreated && fixture) {
        await fixture.owner.execute(sql.raw(`REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${quote(authRoleName)}`));
        await fixture.owner.execute(sql.raw(`REVOKE USAGE ON SCHEMA public FROM ${quote(authRoleName)}`));
        if (!/^rc12_auth_role_[a-f0-9]{32}$/.test(authRoleName)) throw new Error("Unsafe RC-12 role cleanup target");
        await authAdminPool?.query(`DROP ROLE ${quote(authRoleName)}`);
        authRoleCreated = false;
      }
    } finally {
      await authAdminPool?.end();
    }
  }, 90_000);

  it("el rol de acceso inicial no tiene bypass, propiedad ni DML global en catalogo", async () => {
    const role = await authRuntime.execute(sql`
      SELECT current_user, session_user, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb
      FROM pg_roles WHERE rolname = current_user
    `);
    expect(role.rows[0]).toMatchObject({
      current_user: authRoleName,
      session_user: authRoleName,
      rolbypassrls: false,
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
    });

    const memberships = await authRuntime.execute(
      sql`SELECT 1 FROM pg_auth_members WHERE member = (SELECT oid FROM pg_roles WHERE rolname = current_user)`,
    );
    expect(memberships.rows).toHaveLength(0);

    const owned = await authRuntime.execute(sql`
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON c.relnamespace = n.oid
      WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = current_user
    `);
    expect(owned.rows).toHaveLength(0);

    await expect(authPool!.query("SET ROLE neondb_owner")).rejects.toMatchObject({ code: "42501" });

    // Verifica por catalogo que solo tiene grants en las 5 tablas declaradas (sin DML global)
    const grants = await fixture!.owner.execute<{ table_name: string; privilege_type: string }>(sql`
      SELECT table_name, privilege_type
      FROM information_schema.role_table_grants
      WHERE grantee = ${authRoleName} AND table_schema = 'public'
      ORDER BY table_name, privilege_type
    `);
    const grantedTables = [...new Set(grants.rows.map(r => r.table_name))].sort();
    expect(grantedTables).toEqual(["account", "branches", "sessions", "users", "verifications"]);

    // Tablas de negocio sin grant fallan con 42501 y DELETE en users/account tambien se rechaza
    await expect(authRuntime.execute(sql`SELECT id FROM companies`)).rejects.toMatchObject({ cause: { code: "42501" } });
    await expect(authRuntime.execute(sql`SELECT id FROM storage_locations`)).rejects.toMatchObject({ cause: { code: "42501" } });
    await expect(authRuntime.execute(sql`DELETE FROM users WHERE id = ${actorA.id}`)).rejects.toMatchObject({ cause: { code: "42501" } });
    await expect(authRuntime.execute(sql`DELETE FROM account WHERE id = ${actorA.accountId}`)).rejects.toMatchObject({ cause: { code: "42501" } });
  });

  it("dos empresas autentican con Better Auth, aislan branches por RLS y cierran sesion con runtime minimo", async () => {
    const isolatedAuth = createIsolatedAuth();

    // Sin contexto de empresa, branches falla cerrado (0 filas)
    expect((await authRuntime.execute(sql`SELECT id FROM branches`)).rows).toHaveLength(0);

    // Login Empresa A
    const signInA = await isolatedAuth.api.signInEmail({
      body: { email: actorA.email, password: actorA.password },
      asResponse: true,
    });
    expect(signInA.status).toBe(200);
    const cookieA = extractCookieHeader(signInA);
    expect(cookieA).toContain("better-auth.session_token=");

    const sessionA = await isolatedAuth.api.getSession({ headers: new Headers({ cookie: cookieA }) });
    expect(sessionA?.user.id).toBe(actorA.id);
    expect((sessionA?.user as Record<string, unknown>).companyId).toBe(companyA);

    // Login Empresa B independiente
    const signInB = await isolatedAuth.api.signInEmail({
      body: { email: actorB.email, password: actorB.password },
      asResponse: true,
    });
    expect(signInB.status).toBe(200);
    const cookieB = extractCookieHeader(signInB);
    expect(cookieB).toContain("better-auth.session_token=");

    const sessionB = await isolatedAuth.api.getSession({ headers: new Headers({ cookie: cookieB }) });
    expect(sessionB?.user.id).toBe(actorB.id);
    expect((sessionB?.user as Record<string, unknown>).companyId).toBe(companyB);

    // Ambas sesiones persistidas en PostgreSQL
    const countSessions = async (userId: string) =>
      (await fixture!.owner.select({ count: sql<number>`count(*)::int` }).from(schema.sessions).where(eq(schema.sessions.userId, userId)))[0].count;
    expect(await countSessions(actorA.id)).toBe(1);
    expect(await countSessions(actorB.id)).toBe(1);

    // Consulta tenant-scoped de branches bajo RLS con el mismo pool restringido
    const branchesA = await withCompanyContext(
      { companyId: (sessionA!.user as Record<string, unknown>).companyId as string },
      tx => tx.execute(sql`SELECT id FROM branches`),
      authRuntime,
    );
    expect(branchesA.rows.map(r => r.id).sort()).toEqual([branchA1, branchA2].sort());

    const branchesB = await withCompanyContext(
      { companyId: (sessionB!.user as Record<string, unknown>).companyId as string },
      tx => tx.execute(sql`SELECT id FROM branches`),
      authRuntime,
    );
    expect(branchesB.rows.map(r => r.id)).toEqual([branchB]);

    // Al salir de la transaccion, la conexion reutilizada vuelve a fallar cerrado
    expect((await authRuntime.execute(sql`SELECT id FROM branches`)).rows).toHaveLength(0);

    // Logout Empresa A: revoca solo su sesion, Empresa B permanece activa
    await isolatedAuth.api.signOut({ headers: new Headers({ cookie: cookieA }) });
    expect(await countSessions(actorA.id)).toBe(0);
    expect(await isolatedAuth.api.getSession({ headers: new Headers({ cookie: cookieA }) })).toBeNull();
    expect(await countSessions(actorB.id)).toBe(1);
    expect((await isolatedAuth.api.getSession({ headers: new Headers({ cookie: cookieB }) }))?.user.id).toBe(actorB.id);

    // Logout Empresa B: revoca su sesion
    await isolatedAuth.api.signOut({ headers: new Headers({ cookie: cookieB }) });
    expect(await countSessions(actorB.id)).toBe(0);
    expect(await isolatedAuth.api.getSession({ headers: new Headers({ cookie: cookieB }) })).toBeNull();
  });
});
