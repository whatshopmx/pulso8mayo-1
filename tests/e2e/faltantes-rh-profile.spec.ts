import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { hashPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { test as base, expect } from "@playwright/test";
import {
  account,
  branches,
  companies,
  employeeContracts,
  employeeProfiles,
  users,
} from "@/lib/db/schema";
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

type RhEnv = {
  baseURL: string;
  companyA: { id: string; branchId: string; collaboratorId: string; collaboratorName: string; salaryCents: number };
  companyB: { id: string; branchId: string };
  actors: {
    rhA: FunctionalActor;
    finanzasA: FunctionalActor;
    comprasA: FunctionalActor;
    rhB: FunctionalActor;
  };
  readEmployeePosition: (userId: string) => Promise<string | null>;
};

const test = base.extend<object, { rhEnv: RhEnv }>({
  rhEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-05.e requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-05.e refuses to run on the operational endpoint");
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
      const branchB1 = randomUUID();
      const collaboratorId = randomUUID();
      const collaboratorName = "Juan Perez Cocina";
      const salaryCents = 48_500; // $485.00 diarios en centavos
      const now = new Date();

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

      const rhA = makeActor(companyAId, "RH");
      const finanzasA = makeActor(companyAId, "FINANZAS");
      const comprasA = makeActor(companyAId, "COMPRAS");
      const rhB = makeActor(companyBId, "RH");
      const allActors = [rhA, finanzasA, comprasA, rhB];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF05E Empresa A" },
          { id: companyBId, name: "CF05E Empresa B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA1, companyId: companyAId, name: "Sucursal RH A1", code: "RA1", active: true },
          { id: branchB1, companyId: companyBId, name: "Sucursal RH B1", code: "RB1", active: true },
        ]);
        await tx.insert(users).values([
          ...allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.companyId === companyAId ? branchA1 : branchB1,
            role: "ADMIN" as const,
            email: a.email,
            name: `CF05E ${a.profile}`,
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          })),
          {
            id: collaboratorId,
            companyId: companyAId,
            branchId: branchA1,
            role: "EMPLEADO" as const,
            email: `collab-${collaboratorId}@example.invalid`,
            name: collaboratorName,
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          },
        ]);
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
        // Perfiles laborales para el colaborador y para autoservicio propio de Finanzas/Compras
        await tx.insert(employeeProfiles).values([
          { userId: collaboratorId, position: "Cocinero A", curp: "PEJU900101HDFRRL01", createdBy: rhA.id },
          { userId: finanzasA.id, position: "Analista Finanzas", createdBy: rhA.id },
          { userId: comprasA.id, position: "Comprador Sr", createdBy: rhA.id },
        ]);
        await tx.insert(employeeContracts).values({
          userId: collaboratorId,
          companyId: companyAId,
          branchId: branchA1,
          contractNumber: "CTR-CF05E-001",
          startDate: now,
          baseSalary: salaryCents,
          status: "ACTIVE",
          createdBy: rhA.id,
        });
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

      console.info("AF-03 RH fixture", JSON.stringify({
        companies: [companyAId, companyBId], branches: [branchA1, branchB1], collaboratorId,
        actors: allActors.map(({ id, companyId, profile }) => ({ id, companyId, profile })),
      }));
      await provide({
        baseURL: server.baseURL,
        companyA: { id: companyAId, branchId: branchA1, collaboratorId, collaboratorName, salaryCents },
        companyB: { id: companyBId, branchId: branchB1 },
        actors: { rhA, finanzasA, comprasA, rhB },
        readEmployeePosition: async (userId) => {
          const rows = await database.owner
            .select({ position: employeeProfiles.position })
            .from(employeeProfiles)
            .where(eq(employeeProfiles.userId, userId))
            .limit(1);
          return rows[0]?.position ?? null;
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

test("CF-05.e: RH gestiona personal/salarios en UI/API/SQL y recibe 403 en Finanzas y Compras", async ({ page, rhEnv }) => {
  const { baseURL, companyA, actors, readEmployeePosition } = rhEnv;

  await loginFaltantes(page, baseURL, actors.rhA);

  // UI real del directorio de empleados muestra al colaborador de Empresa A
  await page.goto(`${baseURL}/dashboard/employees`);
  await expect(page.getByText(companyA.collaboratorName).first()).toBeVisible();

  // API de expediente con salario visible para RH
  const detailRes = await page.request.get(
    `${baseURL}/api/employees/${companyA.collaboratorId}?includeSalary=true&includeContracts=true`,
  );
  expect(detailRes.status()).toBe(200);
  const detailBody = await detailRes.json();
  expect(JSON.stringify(detailBody)).toContain(String(companyA.salaryCents));

  // RH actualiza puesto del colaborador -> persiste en PostgreSQL
  const putRes = await page.request.put(`${baseURL}/api/employees/${companyA.collaboratorId}`, {
    data: { position: "Jefe de Cocina" },
  });
  expect(putRes.status()).toBe(200);
  expect(await readEmployeePosition(companyA.collaboratorId)).toBe("Jefe de Cocina");

  await page.reload();
  await expect(page.getByText("Jefe de Cocina", { exact: true }).first()).toBeVisible();
  const empty = await page.request.get(`${baseURL}/api/employees?search=${randomUUID()}`);
  expect(empty.status()).toBe(200);
  expect((await empty.json()).data).toEqual([]);

  // Denegaciones cruzadas desde RH: Finanzas y Compras -> 403
  expect((await page.request.get(`${baseURL}/api/budgets`)).status()).toBe(403);
  expect((await page.request.get(`${baseURL}/api/inventory/purchase-orders`)).status()).toBe(403);

  expect((await page.request.get(`${baseURL}/api/employees`)).status()).toBe(200);
  expect(await readEmployeePosition(companyA.collaboratorId)).toBe("Jefe de Cocina");
  expect((await page.request.post(`${baseURL}/api/auth/sign-out`, {
    headers: { origin: baseURL }, data: {},
  })).status()).toBe(200);
  expect((await page.request.get(`${baseURL}/api/employees`)).status()).toBe(401);
});

test("CF-05.e: FINANZAS y COMPRAS reciben 403 en personal de terceros sin fuga salarial pero conservan autoservicio propio", async ({ page, rhEnv }) => {
  const { baseURL, companyA, actors, readEmployeePosition } = rhEnv;
  const forgedHeaders = { "x-functional-profile": "RH", "x-user-role": "OWNER" };

  for (const deniedActor of [actors.finanzasA, actors.comprasA]) {
    await loginFaltantes(page, baseURL, deniedActor);

    // Directorio de empleados -> 403 (sin fuga de nombres ni salarios)
    const listRes = await page.request.get(`${baseURL}/api/employees`, { headers: forgedHeaders });
    expect(listRes.status()).toBe(403);
    expect(await listRes.text()).not.toContain(String(companyA.salaryCents));

    // Expediente de tercero -> 403 (sin fuga de CURP ni salario)
    const otherRes = await page.request.get(
      `${baseURL}/api/employees/${companyA.collaboratorId}?includeSalary=true&includeContracts=true`,
      { headers: forgedHeaders },
    );
    expect(otherRes.status()).toBe(403);
    const otherText = await otherRes.text();
    expect(otherText).not.toContain("PEJU900101HDFRRL01");
    expect(otherText).not.toContain(String(companyA.salaryCents));

    // Intento de modificar expediente ajeno -> 403 sin efectos en SQL
    const putRes = await page.request.put(`${baseURL}/api/employees/${companyA.collaboratorId}`, {
      headers: forgedHeaders,
      data: { position: "Alterado Sin Permiso" },
    });
    expect(putRes.status()).toBe(403);
    expect(await readEmployeePosition(companyA.collaboratorId)).toBe("Jefe de Cocina");

    // Autoservicio propio permanece separado del acceso administrativo -> 200 solo sobre sí mismo
    const selfRes = await page.request.get(`${baseURL}/api/employees/${deniedActor.id}`);
    expect(selfRes.status()).toBe(200);

    await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
  }
});

test("CF-05.e: RH de Empresa B está aislado y no accede a empleados ni salarios de Empresa A", async ({ page, rhEnv }) => {
  const { baseURL, companyA, actors } = rhEnv;

  // Ventana de rate-limit por defecto de Better Auth (3 sign-in/email cada 10s en loopback)
  await page.waitForTimeout(10_500);
  await loginFaltantes(page, baseURL, actors.rhB);

  const listRes = await page.request.get(`${baseURL}/api/employees`);
  expect(listRes.status()).toBe(200);
  const listText = await listRes.text();
  expect(listText).not.toContain(companyA.collaboratorName);
  expect(listText).not.toContain(String(companyA.salaryCents));

  const otherCompanyRes = await page.request.get(
    `${baseURL}/api/employees/${companyA.collaboratorId}?includeSalary=true`,
  );
  expect([403, 404]).toContain(otherCompanyRes.status());
  expect(await otherCompanyRes.text()).not.toContain(String(companyA.salaryCents));

  await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
});
