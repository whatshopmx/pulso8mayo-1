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
  sessions,
  users,
} from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";
import { loginFaltantes } from "../support/faltantes-auth";

type SelfActor = {
  id: string;
  accountId: string;
  companyId: string;
  branchId: string;
  email: string;
  password: string;
  name: string;
  salaryCents: number;
  curp: string;
  rfc: string;
};

type SelfEnv = {
  baseURL: string;
  actors: {
    emp1: SelfActor;
    emp2: SelfActor;
    otherBranch: SelfActor;
    foreignEmployee: SelfActor;
  };
  expireUserSessions: (userId: string) => Promise<void>;
  readEmployeeDepartment: (userId: string) => Promise<string | null>;
};

const test = base.extend<object, { selfEnv: SelfEnv }>({
  selfEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-07 requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-07 refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      const companyId = randomUUID();
      const branchId = randomUUID();
      const otherBranchId = randomUUID();
      const foreignCompanyId = randomUUID();
      const foreignBranchId = randomUUID();
      const now = new Date();

      const makeEmp = (idx: 1 | 2 | 3 | 4, salaryCents: number, curp: string, rfc: string): SelfActor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          branchId,
          email: `cf07-emp${idx}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
          name: `CF07 Colaborador ${idx}`,
          salaryCents,
          curp,
          rfc,
        };
      };

      const emp1 = makeEmp(1, 1200000, "COL1900101HDFRRL01", "COL1900101AA1");
      const emp2 = makeEmp(2, 1950000, "COL2900101HDFRRL02", "COL2900101BB2");
      const otherBranch = { ...makeEmp(3, 2100000, "COL3900101HDFRRL03", "COL3900101CC3"), branchId: otherBranchId };
      const foreignEmployee = {
        ...makeEmp(4, 2400000, "COL4900101HDFRRL04", "COL4900101DD4"),
        companyId: foreignCompanyId, branchId: foreignBranchId,
      };
      const allActors = [emp1, emp2, otherBranch, foreignEmployee];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyId, name: "CF07 Empresa Autoservicio" },
          { id: foreignCompanyId, name: "AF03 Empresa Ajena" },
        ]);
        await tx.insert(branches).values([
          { id: branchId, companyId, name: "Sucursal Propia", code: "S01", active: true },
          { id: otherBranchId, companyId, name: "AF03 Otra Sucursal", code: "S02", active: true },
          { id: foreignBranchId, companyId: foreignCompanyId, name: "AF03 Sucursal Ajena", code: "AJN", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.branchId,
            role: "EMPLEADO" as const,
            email: a.email,
            name: a.name,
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
        await tx.insert(employeeProfiles).values(
          allActors.map((a, idx) => ({
            id: randomUUID(),
            userId: a.id,
            employeeNumber: `EMP-0${idx + 1}`,
            position: idx === 0 ? "Barista" : "Cajero",
            department: idx === 0 ? "Barra" : "Caja",
            hireDate: new Date("2025-03-01"),
            employeeStatus: "ACTIVE" as const,
            curp: a.curp,
            rfc: a.rfc,
            createdBy: a.id,
          })),
        );
        await tx.insert(employeeContracts).values(
          allActors.map((a, idx) => ({
            id: randomUUID(),
            userId: a.id,
            companyId: a.companyId,
            branchId: a.branchId,
            contractNumber: `CTR-SELF-0${idx + 1}`,
            contractType: "INDETERMINATE" as const,
            status: "ACTIVE" as const,
            startDate: new Date("2025-03-01"),
            baseSalary: a.salaryCents,
            createdBy: a.id,
          })),
        );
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

      console.info("AF-03 self-service fixture", JSON.stringify({
        companies: [companyId, foreignCompanyId], branches: [branchId, otherBranchId, foreignBranchId],
        actors: allActors.map(({ id, companyId, branchId }) => ({ id, companyId, branchId })),
      }));
      await provide({
        baseURL: server.baseURL,
        actors: { emp1, emp2, otherBranch, foreignEmployee },
        expireUserSessions: async (userId: string) => {
          await database.owner
            .update(sessions)
            .set({ expiresAt: new Date(Date.now() - 60_000) })
            .where(eq(sessions.userId, userId));
        },
        readEmployeeDepartment: async (userId: string) => {
          const rows = await database.owner
            .select({ department: employeeProfiles.department })
            .from(employeeProfiles)
            .where(eq(employeeProfiles.userId, userId));
          return rows[0]?.department ?? null;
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

test.describe.serial("CF-07 — Aceptación de autoservicio (EMPLEADO)", () => {
  test("Recurso propio accesible, compañero de la misma sucursal bloqueado y coherencia URL/API en módulos sensibles", async ({ browser, selfEnv }) => {
    const ctx = await browser.newContext({ baseURL: selfEnv.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      await loginFaltantes(page, selfEnv.baseURL, selfEnv.actors.emp1);

      // 1. Recursos propios accesibles y no vacíos
      const selfProfile = await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}`);
      expect(selfProfile.status()).toBe(200);
      expect(await selfProfile.text()).toContain(selfEnv.actors.emp1.name);

      const selfContracts = await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}/contracts`);
      expect(selfContracts.status()).toBe(200);
      expect(await selfContracts.text()).toContain(String(selfEnv.actors.emp1.salaryCents));

      expect((await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}/benefits`)).status()).toBe(200);
      expect((await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}/documents`)).status()).toBe(200);
      expect((await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}/training`)).status()).toBe(200);
      expect((await page.request.get(`${selfEnv.baseURL}/api/vacations?userId=${selfEnv.actors.emp1.id}`)).status()).toBe(200);
      expect((await page.request.get(`${selfEnv.baseURL}/api/overtime/requests?userId=${selfEnv.actors.emp1.id}`)).status()).toBe(200);

      // 2. Compañero en la MISMA sucursal estrictamente inaccesible (sin fuga de salario/CURP/RFC)
      expect((await page.request.get(`${selfEnv.baseURL}/api/employees`)).status()).toBe(403);

      const peerProfile = await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}`);
      expect(peerProfile.status()).toBe(403);
      const peerBody = await peerProfile.text();
      expect(peerBody).not.toContain(selfEnv.actors.emp2.email);
      expect(peerBody).not.toContain(String(selfEnv.actors.emp2.salaryCents));
      expect(peerBody).not.toContain(selfEnv.actors.emp2.curp);
      expect(peerBody).not.toContain(selfEnv.actors.emp2.rfc);

      const peerContracts = await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}/contracts`);
      expect(peerContracts.status()).toBe(403);
      expect(await peerContracts.text()).not.toContain(String(selfEnv.actors.emp2.salaryCents));

      expect((await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}/benefits`)).status()).toBe(403);
      expect((await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}/documents`)).status()).toBe(403);
      expect((await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}/training`)).status()).toBe(403);

      expect(
        (
          await page.request.put(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}`, {
            data: { department: "IntentoCompanero" },
          })
        ).status(),
      ).toBe(403);
      expect(await selfEnv.readEmployeeDepartment(selfEnv.actors.emp2.id)).toBe("Caja");

      for (const target of [selfEnv.actors.otherBranch, selfEnv.actors.foreignEmployee]) {
        const denied = await page.request.get(`${selfEnv.baseURL}/api/employees/${target.id}?includeSalary=true&includeContracts=true`);
        expect(denied.status()).toBe(403);
        const body = await denied.text();
        for (const secret of [target.email, String(target.salaryCents), target.curp, target.rfc]) {
          expect(body).not.toContain(secret);
        }
        expect((await page.request.put(`${selfEnv.baseURL}/api/employees/${target.id}`, {
          data: { department: "AF03 Forbidden" },
        })).status()).toBe(403);
        expect(await selfEnv.readEmployeeDepartment(target.id)).toBe("Caja");
      }
      const empty = await page.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}/documents`);
      expect(empty.status()).toBe(200);
      expect((await empty.json()).data).toEqual([]);

      // 3. Coherencia API + URL en nómina y funciones sensibles
      expect(
        (
          await page.request.post(`${selfEnv.baseURL}/api/payroll/run`, {
            data: { startDate: "2026-11-01", endDate: "2026-11-15" },
          })
        ).status(),
      ).toBe(403);
      expect((await page.request.get(`${selfEnv.baseURL}/api/payroll/aguinaldo`)).status()).toBe(403);
      expect(
        (
          await page.request.put(`${selfEnv.baseURL}/api/finance/cash-flow/assumptions`, {
            data: { openingBalanceCents: 100000 },
          })
        ).status(),
      ).toBe(403);

      await page.goto(`${selfEnv.baseURL}/dashboard/profile`);
      await expect(page.getByText(selfEnv.actors.emp1.name, { exact: true }).first()).toBeVisible();
      await expect(page.getByText(/403 · Acceso denegado/i)).toHaveCount(0);

      await page.goto(`${selfEnv.baseURL}/dashboard/labor/payroll`);
      await expect(page.getByText(/403 · Acceso denegado/i)).toBeVisible();

      await page.goto(`${selfEnv.baseURL}/dashboard/finance`);
      await expect(page.getByText(/403 · Acceso denegado/i)).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("Sesión expirada y logout producen respuesta controlada (401 / /sign-in) sin datos residuales", async ({ browser, selfEnv }) => {
    const ctx1 = await browser.newContext({ baseURL: selfEnv.baseURL, viewport: { width: 1280, height: 800 } });
    const ctx2 = await browser.newContext({ baseURL: selfEnv.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      // 1. Sesión expirada (expiresAt en el pasado)
      const page1 = await ctx1.newPage();
      await loginFaltantes(page1, selfEnv.baseURL, selfEnv.actors.emp1);
      expect((await page1.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}`)).status()).toBe(200);

      await selfEnv.expireUserSessions(selfEnv.actors.emp1.id);
      const afterExpire = await page1.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}`);
      expect(afterExpire.status()).toBe(401);
      const expiredText = await afterExpire.text();
      expect(expiredText).not.toContain(selfEnv.actors.emp1.email);
      expect(expiredText).not.toContain(String(selfEnv.actors.emp1.salaryCents));

      // 2. Logout explícito
      const page2 = await ctx2.newPage();
      await loginFaltantes(page2, selfEnv.baseURL, selfEnv.actors.emp2);
      expect((await page2.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}`)).status()).toBe(200);

      const signOutStatus = await page2.evaluate(async () => {
        const res = await fetch("/api/auth/sign-out", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          credentials: "include",
        });
        return res.status;
      });
      expect(signOutStatus).toBe(200);

      const afterLogout = await page2.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp2.id}`);
      expect(afterLogout.status()).toBe(401);
      expect(await afterLogout.text()).not.toContain(selfEnv.actors.emp2.email);

      await page2.goto(`${selfEnv.baseURL}/dashboard/profile`);
      await expect(page2).toHaveURL(/\/sign-in/);
      await page1.waitForTimeout(10_500); // Preserve the real Better Auth login limit.
      await loginFaltantes(page1, selfEnv.baseURL, selfEnv.actors.emp1);
      expect((await page1.request.get(`${selfEnv.baseURL}/api/employees/${selfEnv.actors.emp1.id}`)).status()).toBe(200);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
