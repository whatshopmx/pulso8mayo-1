import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { hashPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { test as base, expect } from "@playwright/test";
import { account, branches, companies, sessions, users } from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";

type Actor = { id: string; accountId: string; companyId: string; branchIds: string[]; email: string; password: string };
type Environment = { baseURL: string; actors: Actor[]; countSessions: (userId: string) => Promise<number> };

export const test = base.extend<object, { environment: Environment }>({
  environment: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-04 requires TEST_DATABASE_URL for an isolated fixture");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map(file => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => {
      try { return new URL(value).hostname.replace(/-pooler(?=\.)/, ""); }
      catch { throw new Error("CF-04 requires valid database endpoint URLs"); }
    };
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map(layer => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-04 refuses a fixture on the operational endpoint");
      }
    }
    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // This Next smoke needs the current branches projection. Extend only its
      // disposable 0158 fixture; leave the historical baseline tests unchanged.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      await database.owner.execute(sql`ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid`);
      const actors: Actor[] = [2, 1].map(count => {
        const id = randomUUID();
        return { id, accountId: randomUUID(), companyId: randomUUID(), branchIds: Array.from({ length: count }, () => randomUUID()),
          email: `${id}@example.invalid`, password: `Synthetic-${randomUUID()}` };
      });
      const passwords = await Promise.all(actors.map(actor => hashPassword(actor.password)));
      const now = new Date();
      const seed = () => database.owner.transaction(async tx => {
        await tx.insert(companies).values(actors.map((actor, n) => ({ id: actor.companyId, name: `CF04 Tenant ${n}` }))).onConflictDoNothing();
        await tx.insert(branches).values(actors.flatMap(actor => actor.branchIds.map(id => ({ id, companyId: actor.companyId, name: `CF04 Branch ${id}` })))).onConflictDoNothing();
        await tx.insert(users).values(actors.map(actor => ({ id: actor.id, companyId: actor.companyId, role: "ADMIN" as const,
          email: actor.email, name: "CF04 Synthetic Admin", emailVerified: true, createdAt: now, updatedAt: now }))).onConflictDoNothing();
        await tx.insert(account).values(actors.map((actor, n) => ({ id: actor.accountId, userId: actor.id, accountId: actor.id,
          providerId: "credential", password: passwords[n], createdAt: now, updatedAt: now }))).onConflictDoNothing();
      });
      await seed(); await seed();
      expect((await database.owner.select({ id: users.id }).from(users))).toHaveLength(2);
      expect((await database.owner.select({ id: account.id }).from(account))).toHaveLength(2);
      expect((await database.owner.select({ id: companies.id }).from(companies))).toHaveLength(2);
      expect((await database.owner.select({ id: branches.id }).from(branches))).toHaveLength(3);
      // Next loads local dotenv files too: blank provider/runtime values rather
      // than omitting them and accidentally inheriting operational credentials.
      const inherited = { ...localEnv, ...process.env };
      const external = Object.fromEntries(Object.keys(inherited).filter(key =>
        /DATABASE_URL$/.test(key) || /^(R2_|QSTASH_|UPSTASH_|WASENDER_|WHAPI_|RESEND_|FISCALAPI_|OPENAI_|ANTHROPIC_|INNGEST_)/.test(key)
      ).map(key => [key, ""]));
      // Auth uses the isolated owner boundary by default, as in the current
      // application. When RC12_MINIMAL_RUNTIME=1 is set, grant only the minimal
      // Better Auth + RLS branches privileges to the NOBYPASSRLS role and boot
      // Next with DATABASE_URL pointing to that restricted LOGIN.
      const minimalRuntime = process.env.RC12_MINIMAL_RUNTIME === "1";
      if (minimalRuntime) {
        const quotedRole = `"${database.roleName.replaceAll('"', '""')}"`;
        await database.owner.transaction(async tx => {
          await tx.execute(sql`ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY`);
          await tx.execute(sql`DROP POLICY IF EXISTS "sec05_branches_tenant_isolation" ON public.branches`);
          await tx.execute(sql`
            CREATE POLICY "sec05_branches_tenant_isolation" ON public.branches
            USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
            WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
          `);
          await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${quotedRole}`));
          await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE ON public.users, public.account TO ${quotedRole}`));
          await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions, public.verifications TO ${quotedRole}`));
          await tx.execute(sql.raw(`GRANT SELECT ON public.branches TO ${quotedRole}`));
        });
      }
      const nextDatabase = minimalRuntime ? { ...database, ownerUrl: database.runtimeUrl } : database;
      server = await startSalesRuntimeNextServer(nextDatabase, { env: {
        ...external,
        NODE_OPTIONS: [process.env.NODE_OPTIONS, "--use-system-ca"].filter(Boolean).join(" "),
      } });
      await provide({ baseURL: server.baseURL, actors, countSessions: async userId => {
        const rows = await database.owner.select({ count: sql<number>`count(*)::int` }).from(sessions).where(eq(sessions.userId, userId));
        return rows[0].count;
      } });
    } finally {
      try { await server?.close(); }
      finally { await database.close(); }
    }
  }, { scope: "worker", timeout: 240_000 }],
});
export { expect };
