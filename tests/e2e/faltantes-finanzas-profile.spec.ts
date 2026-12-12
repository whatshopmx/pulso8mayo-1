import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { hashPassword } from "better-auth/crypto";
import { and, eq, sql } from "drizzle-orm";
import { test as base, expect } from "@playwright/test";
import { account, branchBudgets, branches, companies, costCenters, users } from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";
import { loginFaltantes } from "../support/faltantes-auth";

type FunctionalActor = {
  id: string;
  accountId: string;
  companyId: string;
  profile: "FINANZAS" | "COMPRAS" | "RH";
  email: string;
  password: string;
};

type FinanzasEnv = {
  baseURL: string;
  month: string;
  companyA: { id: string; branchA1: string; branchA2: string; costCenterId: string };
  companyB: { id: string; branchB1: string; costCenterId: string };
  actors: {
    finanzasA: FunctionalActor;
    comprasA: FunctionalActor;
    rhA: FunctionalActor;
    finanzasB: FunctionalActor;
  };
  readBudgetCents: (branchId: string, costCenterId: string, month: string) => Promise<number | null>;
};

const test = base.extend<object, { finanzasEnv: FinanzasEnv }>({
  finanzasEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-05.c requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-05.c refuses to run on the operational endpoint");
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
      const branchA1 = randomUUID();
      const branchA2 = randomUUID();
      const branchB1 = randomUUID();
      const ccA = randomUUID();
      const ccB = randomUUID();
      const now = new Date();
      const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

      const makeActor = (companyId: string, profile: "FINANZAS" | "COMPRAS" | "RH"): FunctionalActor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          profile,
          email: `${profile.toLowerCase()}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
        };
      };

      const finanzasA = makeActor(companyAId, "FINANZAS");
      const comprasA = makeActor(companyAId, "COMPRAS");
      const rhA = makeActor(companyAId, "RH");
      const finanzasB = makeActor(companyBId, "FINANZAS");
      const allActors = [finanzasA, comprasA, rhA, finanzasB];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF05C Empresa A" },
          { id: companyBId, name: "CF05C Empresa B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA1, companyId: companyAId, name: "Sucursal Norte A", code: "A1", active: true },
          { id: branchA2, companyId: companyAId, name: "Sucursal Sur A", code: "A2", active: true },
          { id: branchB1, companyId: companyBId, name: "Sucursal Unica B", code: "B1", active: true },
        ]);
        await tx.insert(costCenters).values([
          { id: ccA, companyId: companyAId, code: "CC-OPS", name: "Operación A", accountingLine: "OPEX", active: true },
          { id: ccB, companyId: companyBId, code: "CC-OPB", name: "Operación B", accountingLine: "OPEX", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            role: "ADMIN" as const,
            email: a.email,
            name: `CF05C ${a.profile}`,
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
          await tx.execute(
            sql`INSERT INTO user_functional_profiles (user_id, company_id, profile) VALUES (${a.id}, ${a.companyId}::uuid, ${a.profile})`,
          );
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

      console.info("AF-02 finance fixture", JSON.stringify({
        companies: [companyAId, companyBId], branches: [branchA1, branchA2, branchB1],
        actors: allActors.map(({ id, companyId, profile }) => ({ id, companyId, profile })),
      }));
      await provide({
        baseURL: server.baseURL,
        month,
        companyA: { id: companyAId, branchA1, branchA2, costCenterId: ccA },
        companyB: { id: companyBId, branchB1, costCenterId: ccB },
        actors: { finanzasA, comprasA, rhA, finanzasB },
        readBudgetCents: async (branchId, costCenterId, m) => {
          const rows = await database.owner
            .select({ amount: branchBudgets.amount })
            .from(branchBudgets)
            .where(
              and(
                eq(branchBudgets.branchId, branchId),
                eq(branchBudgets.costCenterId, costCenterId),
                eq(branchBudgets.month, m),
              ),
            )
            .limit(1);
          return rows[0]?.amount ?? null;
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

test("CF-05.c: FINANZAS completa UI/API/persistencia de presupuestos y respeta alcance empresa/sucursal", async ({ page, finanzasEnv }) => {
  const { baseURL, month, companyA, companyB, actors, readBudgetCents } = finanzasEnv;

  await loginFaltantes(page, baseURL, actors.finanzasA);

  // UI carga la pantalla real de presupuestos con las 2 sucursales de Empresa A y sin fuga de Empresa B
  await page.goto(`${baseURL}/dashboard/budgets`);
  await expect(page.getByText("Sucursal Norte A")).toBeVisible();
  await expect(page.getByText("Sucursal Sur A")).toBeVisible();
  await expect(page.getByText("Sucursal Unica B")).toHaveCount(0);

  // API PUT captura presupuesto real en PostgreSQL ($12,500.00 = 1_250_000 centavos)
  const putRes = await page.request.put(`${baseURL}/api/budgets`, {
    data: {
      branchId: companyA.branchA1,
      costCenterId: companyA.costCenterId,
      month,
      amount: 1_250_000,
    },
  });
  expect(putRes.status()).toBe(200);
  expect(await readBudgetCents(companyA.branchA1, companyA.costCenterId, month)).toBe(1_250_000);

  // Recarga UI y verifica el monto persistido
  await page.reload();
  await expect(page.getByText("$12,500.00").first()).toBeVisible();

  // Filtro por sucursal específica de su empresa
  const scopedGet = await page.request.get(`${baseURL}/api/budgets?month=${month}&branchId=${companyA.branchA2}`);
  expect(scopedGet.status()).toBe(200);
  const scopedBody = await scopedGet.json();
  expect(scopedBody.rows.map((r: { branchId: string }) => r.branchId)).toEqual([companyA.branchA2]);

  // Intento de escritura en sucursal de Empresa B -> rechazado sin persistencia
  const crossPut = await page.request.put(`${baseURL}/api/budgets`, {
    data: {
      branchId: companyB.branchB1,
      costCenterId: companyB.costCenterId,
      month,
      amount: 500_000,
    },
  });
  expect(crossPut.status()).toBe(400);
  expect(await readBudgetCents(companyB.branchB1, companyB.costCenterId, month)).toBeNull();

  // AF-02 / 19.5: empty scope and validation failure keep the saved budget intact.
  const empty = await page.request.get(`${baseURL}/api/budgets?month=${month}&branchId=${companyB.branchB1}`);
  expect(empty.status()).toBe(200);
  expect((await empty.json()).rows).toEqual([]);
  expect((await page.request.get(`${baseURL}/api/budgets?month=invalid`)).status()).toBe(400);
  expect((await page.request.get(`${baseURL}/api/budgets?month=${month}`)).status()).toBe(200);
  expect(await readBudgetCents(companyA.branchA1, companyA.costCenterId, month)).toBe(1_250_000);
  expect((await page.request.post(`${baseURL}/api/auth/sign-out`, {
    headers: { origin: baseURL }, data: {},
  })).status()).toBe(200);
  expect((await page.request.get(`${baseURL}/api/budgets`)).status()).toBe(401);
});

test("CF-05.c: COMPRAS y RH reciben 403 en lectura/escritura de presupuestos sin efectos ni fuga", async ({ page, finanzasEnv }) => {
  const { baseURL, month, companyA, actors, readBudgetCents } = finanzasEnv;

  for (const deniedActor of [actors.comprasA, actors.rhA]) {
    await loginFaltantes(page, baseURL, deniedActor);

    // Incluso enviando cabecera manipulada del cliente, el servidor impone el perfil persistido
    const forgedHeaders = { "x-functional-profile": "FINANZAS", "x-user-role": "OWNER" };

    const getRes = await page.request.get(`${baseURL}/api/budgets?month=${month}`, {
      headers: forgedHeaders,
    });
    expect(getRes.status()).toBe(403);
    const getBody = await getRes.json();
    expect(getBody.rows).toBeUndefined();

    const putRes = await page.request.put(`${baseURL}/api/budgets`, {
      headers: forgedHeaders,
      data: {
        branchId: companyA.branchA1,
        costCenterId: companyA.costCenterId,
        month,
        amount: 9_999_900,
      },
    });
    expect(putRes.status()).toBe(403);

    // Oráculo SQL: el presupuesto de Empresa A sigue intacto en 1_250_000
    expect(await readBudgetCents(companyA.branchA1, companyA.costCenterId, month)).toBe(1_250_000);

    await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
  }
});

test("CF-05.c: FINANZAS de Empresa B está aislado y no ve datos financieros de Empresa A", async ({ page, finanzasEnv }) => {
  const { baseURL, month, companyB, actors } = finanzasEnv;

  await loginFaltantes(page, baseURL, actors.finanzasB);

  const getRes = await page.request.get(`${baseURL}/api/budgets?month=${month}`);
  expect(getRes.status()).toBe(200);
  const body = await getRes.json();
  expect(body.rows.map((r: { branchId: string }) => r.branchId)).toEqual([companyB.branchB1]);

  await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
});
