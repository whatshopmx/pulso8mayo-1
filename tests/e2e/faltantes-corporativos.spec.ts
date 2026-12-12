import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { test as base, expect } from "@playwright/test";
import { account, branches, companies, users } from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";
import { loginFaltantes } from "../support/faltantes-auth";

type CorpActor = {
  id: string;
  accountId: string;
  companyId: string;
  role: "OWNER" | "ADMIN";
  functionalProfile?: "FINANZAS" | "COMPRAS" | "RH";
  email: string;
  password: string;
  label: string;
};

type CorpEnv = {
  baseURL: string;
  branchAId: string;
  branchBId: string;
  setProfile: (actor: CorpActor, profile: string) => Promise<void>;
  actors: {
    ownerA: CorpActor;
    ownerB: CorpActor;
    operaciones: CorpActor;
    finanzas: CorpActor;
    compras: CorpActor;
    rh: CorpActor;
  };
};

const test = base.extend<object, { corpEnv: CorpEnv }>({
  corpEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-05 requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-05 refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // Current branches projection, scoped to this disposable 0158 fixture.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      await database.owner.execute(sql`
        CREATE TABLE IF NOT EXISTS user_functional_profiles (
          user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          company_id uuid NOT NULL,
          profile text NOT NULL,
          updated_at timestamptz DEFAULT now()
        )
      `);

      const companyAId = randomUUID();
      const companyBId = randomUUID();
      const branchAId = randomUUID();
      const branchBId = randomUUID();
      const now = new Date();

      const makeActor = (
        label: string,
        companyId: string,
        role: "OWNER" | "ADMIN",
        functionalProfile?: "FINANZAS" | "COMPRAS" | "RH",
      ): CorpActor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          role,
          functionalProfile,
          email: `cf05-${label}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
          label,
        };
      };

      const ownerA = makeActor("owner-a", companyAId, "OWNER");
      const ownerB = makeActor("owner-b", companyBId, "OWNER");
      const operaciones = makeActor("operaciones", companyAId, "ADMIN");
      const finanzas = makeActor("finanzas", companyAId, "ADMIN", "FINANZAS");
      const compras = makeActor("compras", companyAId, "ADMIN", "COMPRAS");
      const rh = makeActor("rh", companyAId, "ADMIN", "RH");

      const allActors = [ownerA, ownerB, operaciones, finanzas, compras, rh];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF05 Empresa A" },
          { id: companyBId, name: "CF05 Empresa B" },
        ]);
        await tx.insert(branches).values([
          { id: branchAId, companyId: companyAId, name: "Sucursal A1", code: "SA1", active: true },
          { id: branchBId, companyId: companyBId, name: "Sucursal B1", code: "SB1", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.companyId === companyAId ? branchAId : branchBId,
            role: a.role,
            email: a.email,
            name: `CF05 ${a.label.toUpperCase()}`,
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          })),
        );
        await tx.insert(account).values(
          allActors.map((a, idx) => ({
            id: a.accountId,
            userId: a.id,
            accountId: a.id,
            providerId: "credential",
            password: hashed[idx],
            createdAt: now,
            updatedAt: now,
          })),
        );
        for (const a of allActors) {
          if (a.functionalProfile) {
            await tx.execute(
              sql`INSERT INTO user_functional_profiles (user_id, company_id, profile) VALUES (${a.id}, ${a.companyId}::uuid, ${a.functionalProfile})`,
            );
          }
        }
      });

      const inherited = { ...localEnv, ...process.env };
      const external = Object.fromEntries(
        Object.keys(inherited)
          .filter(
            (key) =>
              /DATABASE_URL$/.test(key) ||
              /^(R2_|QSTASH_|UPSTASH_|WASENDER_|WHAPI_|RESEND_|FISCALAPI_|OPENAI_|ANTHROPIC_|INNGEST_)/.test(key),
          )
          .map((key) => [key, ""]),
      );

      server = await startSalesRuntimeNextServer(database, {
        env: {
          ...external,
          NODE_OPTIONS: [process.env.NODE_OPTIONS, "--use-system-ca"].filter(Boolean).join(" "),
        },
      });

      console.info("AF-01 corporate fixture", JSON.stringify({
        companies: [companyAId, companyBId], branches: [branchAId, branchBId],
        actors: allActors.map(({ id, companyId, role, label }) => ({ id, companyId, role, label })),
      }));
      await provide({
        baseURL: server.baseURL,
        branchAId,
        branchBId,
        actors: { ownerA, ownerB, operaciones, finanzas, compras, rh },
        setProfile: async (actor, profile) => {
          await database.owner.execute(sql`UPDATE user_functional_profiles SET profile = ${profile}
            WHERE user_id = ${actor.id} AND company_id = ${actor.companyId}::uuid`);
        },
      });
    } finally {
      try {
        await server?.close();
      } finally {
        await database.close();
      }
    }
  }, { scope: "worker", timeout: 240_000 }],
});

test.describe.serial("CF-05 — Aceptación de perfiles corporativos (OWNER, OPERACIONES, FINANZAS, COMPRAS, RH + aislamiento entre empresas)", () => {
  test("OWNER y OPERACIONES conservan acceso corporativo completo; OWNER_B queda aislado de Empresa A", async ({ browser, corpEnv }) => {
    const ctxOwnerA = await browser.newContext({ baseURL: corpEnv.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxOwnerB = await browser.newContext({ baseURL: corpEnv.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxOps = await browser.newContext({ baseURL: corpEnv.baseURL, viewport: { width: 1280, height: 800 } });

    try {
      const pageA = await ctxOwnerA.newPage();
      await loginFaltantes(pageA, corpEnv.baseURL, corpEnv.actors.ownerA);

      // OWNER accede a Finanzas, Compras y RH sin 403
      expect((await pageA.request.get(`${corpEnv.baseURL}/api/finance/payees`)).status()).toBe(200);
      expect((await pageA.request.get(`${corpEnv.baseURL}/api/inventory/suppliers`)).status()).toBe(200);
      expect((await pageA.request.get(`${corpEnv.baseURL}/api/employees`)).status()).toBe(200);
      expect((await pageA.request.get(`${corpEnv.baseURL}/api/leave/types`)).status()).toBe(200);

      await pageA.goto(`${corpEnv.baseURL}/dashboard/finance`);
      await expect(pageA.getByText(/403 · Acceso denegado/i)).toHaveCount(0);

      // OWNER_B (Empresa B): aislado de Empresa A
      const pageB = await ctxOwnerB.newPage();
      await loginFaltantes(pageB, corpEnv.baseURL, corpEnv.actors.ownerB);
      const empRespB = await pageB.request.get(`${corpEnv.baseURL}/api/employees`);
      expect(empRespB.status()).toBe(200);
      const empBodyB = await empRespB.text();
      expect(empBodyB).not.toContain(corpEnv.actors.ownerA.email);
      expect(empBodyB).not.toContain(corpEnv.actors.rh.email);
      const crossEmp = await pageB.request.get(`${corpEnv.baseURL}/api/employees/${corpEnv.actors.rh.id}`);
      expect([403, 404]).toContain(crossEmp.status());

      // OPERACIONES (ADMIN sin perfil funcional): conserva acceso operativo corporativo
      const pageOps = await ctxOps.newPage();
      await loginFaltantes(pageOps, corpEnv.baseURL, corpEnv.actors.operaciones);
      const opsSession = await pageOps.request.get(`${corpEnv.baseURL}/api/auth/get-session`);
      expect(opsSession.status()).toBe(200);
      const opsIdentity = await opsSession.json();
      expect(opsIdentity.user).toMatchObject({ id: corpEnv.actors.operaciones.id, role: "ADMIN" });
      expect(opsIdentity.user).not.toHaveProperty("functionalProfile");
      expect((await pageOps.request.get(`${corpEnv.baseURL}/api/budgets`)).status()).toBe(200);
      expect((await pageOps.request.get(`${corpEnv.baseURL}/api/inventory/suppliers`)).status()).toBe(200);
      expect((await pageOps.request.get(`${corpEnv.baseURL}/api/employees`)).status()).toBe(200);

      // AF-01: OWNER and OPERACIONES each prove visible data, empty/error states
      // and tenant isolation using their own real session, not shared ADMIN auth.
      for (const [page, actor] of [
        [pageA, corpEnv.actors.ownerA],
        [pageOps, corpEnv.actors.operaciones],
      ] as const) {
        const directory = await page.request.get(`${corpEnv.baseURL}/api/employees?branchId=${corpEnv.branchAId}`);
        expect(directory.status()).toBe(200);
        const data = await directory.json();
        expect(data.data.map((employee: { userId: string }) => employee.userId)).toContain(actor.id);
        expect(JSON.stringify(data)).toContain(corpEnv.actors.rh.email);
        expect(JSON.stringify(data)).not.toContain(corpEnv.actors.ownerB.email);

        const foreignBranch = await page.request.get(`${corpEnv.baseURL}/api/employees?branchId=${corpEnv.branchBId}`);
        expect(foreignBranch.status()).toBe(200);
        expect((await foreignBranch.json()).data).toEqual([]);
        const foreignEmployee = `${corpEnv.baseURL}/api/employees/${corpEnv.actors.ownerB.id}`;
        expect([403, 404]).toContain((await page.request.get(foreignEmployee)).status());
        expect([403, 404]).toContain((await page.request.put(foreignEmployee, {
          data: { department: "AF01 forbidden tenant write" },
        })).status());

        const invalidMonth = await page.request.get(`${corpEnv.baseURL}/api/budgets?month=invalid`);
        expect(invalidMonth.status()).toBe(400);
        expect((await page.request.get(`${corpEnv.baseURL}/api/budgets`)).status()).toBe(200);
        await page.goto(`${corpEnv.baseURL}/dashboard/employees`);
        await expect(page.getByText("CF05 RH", { exact: true }).first()).toBeVisible();
        await expect(page.getByText("CF05 OWNER-B", { exact: true })).toHaveCount(0);

        expect((await page.request.post(`${corpEnv.baseURL}/api/auth/sign-out`, {
          headers: { origin: corpEnv.baseURL }, data: {},
        })).status()).toBe(200);
        expect((await page.request.get(`${corpEnv.baseURL}/api/employees`)).status()).toBe(401);
        await page.goto(`${corpEnv.baseURL}/dashboard/employees`);
        await expect(page).toHaveURL(/\/sign-in/);
      }
    } finally {
      await ctxOwnerA.close();
      await ctxOwnerB.close();
      await ctxOps.close();
    }
  });

  test("FINANZAS, COMPRAS y RH tienen permisos distintos, coherencia URL/API y denegaciones cruzadas (CF-05.a–g)", async ({ browser, corpEnv }) => {
    const ctxFin = await browser.newContext({ baseURL: corpEnv.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxComp = await browser.newContext({ baseURL: corpEnv.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxRh = await browser.newContext({ baseURL: corpEnv.baseURL, viewport: { width: 1280, height: 800 } });

    try {
      // Respeta ventana de rate-limit de Better Auth tras los 3 logins del test anterior (sin debilitar prod)
      const pageFin = await ctxFin.newPage();
      await pageFin.waitForTimeout(10_500);
      await loginFaltantes(pageFin, corpEnv.baseURL, corpEnv.actors.finanzas);

      // FINANZAS: permitido en Finanzas, denegado en Compras y RH (API + URL)
      expect((await pageFin.request.get(`${corpEnv.baseURL}/api/finance/payees`)).status()).toBe(200);
      expect((await pageFin.request.get(`${corpEnv.baseURL}/api/finance/commissions`)).status()).toBe(200);
      expect((await pageFin.request.get(`${corpEnv.baseURL}/api/finance/commission-rates`)).status()).toBe(200);
      expect((await pageFin.request.get(`${corpEnv.baseURL}/api/inventory/suppliers`)).status()).toBe(403);
      expect((await pageFin.request.get(`${corpEnv.baseURL}/api/employees/search`)).status()).toBe(403);
      expect((await pageFin.request.get(`${corpEnv.baseURL}/api/overtime/requests`)).status()).toBe(403);
      await pageFin.goto(`${corpEnv.baseURL}/dashboard/employees`);
      await expect(pageFin.getByText(/403 · Acceso denegado/i)).toBeVisible();

      // COMPRAS: permitido en Compras + cost-centers lectura, denegado en Finanzas y RH (API + URL)
      const pageComp = await ctxComp.newPage();
      await loginFaltantes(pageComp, corpEnv.baseURL, corpEnv.actors.compras);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/inventory/suppliers`)).status()).toBe(200);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/inventory/receiving?branchId=${corpEnv.branchAId}`)).status()).toBe(200);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/cost-centers`)).status()).toBe(200);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/finance/payees`)).status()).toBe(403);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/finance/payment-requests`)).status()).toBe(403);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/employees/search`)).status()).toBe(403);
      expect((await pageComp.request.get(`${corpEnv.baseURL}/api/leave/types`)).status()).toBe(403);
      await pageComp.goto(`${corpEnv.baseURL}/dashboard/finance`);
      await expect(pageComp.getByText(/403 · Acceso denegado/i)).toBeVisible();

      // RH: permitido en RH/laboral, denegado en Finanzas y Compras (API + URL)
      const pageRh = await ctxRh.newPage();
      await loginFaltantes(pageRh, corpEnv.baseURL, corpEnv.actors.rh);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/employees/audit`)).status()).toBe(200);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/leave/types`)).status()).toBe(200);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/overtime/requests`)).status()).toBe(200);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/finance/payees`)).status()).toBe(403);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/finance/payment-requests`)).status()).toBe(403);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/inventory/suppliers`)).status()).toBe(403);
      expect((await pageRh.request.get(`${corpEnv.baseURL}/api/inventory/receiving`)).status()).toBe(403);
      await pageRh.goto(`${corpEnv.baseURL}/dashboard/finance`);
      await expect(pageRh.getByText(/403 · Acceso denegado/i)).toBeVisible();
    } finally {
      await ctxFin.close();
      await ctxComp.close();
      await ctxRh.close();
    }
  });

  test("perfil persistido inválido conserva identidad ADMIN pero no hereda acceso corporativo", async ({ browser, corpEnv }) => {
    const actor = corpEnv.actors.finanzas;
    const context = await browser.newContext({ baseURL: corpEnv.baseURL });
    // Fault injection is restricted to this disposable actor/company pair.
    try {
      await corpEnv.setProfile(actor, "INEXISTENTE");
      const page = await context.newPage();
      await page.waitForTimeout(10_500); // Preserve Better Auth's real login rate limit.
      await loginFaltantes(page, corpEnv.baseURL, actor);
      const session = await page.request.get(`${corpEnv.baseURL}/api/auth/get-session`);
      expect(session.status()).toBe(200);
      expect((await session.json()).user).toMatchObject({
        id: actor.id, companyId: actor.companyId, role: "ADMIN", functionalProfile: "INEXISTENTE",
      });
      for (const path of ["/api/finance/payees", "/api/inventory/suppliers", "/api/employees"]) {
        expect((await page.request.get(`${corpEnv.baseURL}${path}`)).status()).toBe(403);
      }
      for (const path of ["/dashboard/finance", "/dashboard/inventory/suppliers", "/dashboard/employees"]) {
        await page.goto(`${corpEnv.baseURL}${path}`);
        await expect(page.getByText(/403 · Acceso denegado/i)).toBeVisible();
      }
    } finally {
      try { await corpEnv.setProfile(actor, "FINANZAS"); }
      finally { await context.close(); }
    }
  });
});
