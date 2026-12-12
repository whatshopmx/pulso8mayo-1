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

type BranchActor = {
  id: string;
  accountId: string;
  companyId: string;
  branchId: string;
  role: "GERENTE" | "SUPERVISOR" | "EMPLEADO";
  email: string;
  password: string;
  name: string;
};

type BranchEnv = {
  baseURL: string;
  companyId: string;
  branchAId: string;
  branchBId: string;
  actors: {
    gerenteA: BranchActor;
    supervisorB: BranchActor;
    empA: BranchActor;
    empB: BranchActor;
    foreignEmployee: BranchActor;
  };
  secrets: {
    empBSalaryCents: number;
    empBCurp: string;
    empBRfc: string;
  };
  revokeUserSessions: (userId: string) => Promise<void>;
  readEmployeeDepartment: (userId: string) => Promise<string | null>;
};

const test = base.extend<object, { branchEnv: BranchEnv }>({
  branchEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-06 requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-06 refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // Extend only this disposable fixture to the current branches projection.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      const companyId = randomUUID();
      const foreignCompanyId = randomUUID();
      const foreignBranchId = randomUUID();
      const branchAId = randomUUID();
      const branchBId = randomUUID();
      const now = new Date();

      const makeActor = (
        label: string,
        branchId: string,
        role: "GERENTE" | "SUPERVISOR" | "EMPLEADO",
      ): BranchActor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          branchId,
          role,
          email: `cf06-${label}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
          name: `CF06 ${label.toUpperCase()}`,
        };
      };

      const gerenteA = makeActor("gerente-a", branchAId, "GERENTE");
      const supervisorB = makeActor("supervisor-b", branchBId, "SUPERVISOR");
      const empA = makeActor("emp-a", branchAId, "EMPLEADO");
      const empB = makeActor("emp-b", branchBId, "EMPLEADO");
      const foreignEmployee = { ...makeActor("emp-foreign", foreignBranchId, "EMPLEADO"), companyId: foreignCompanyId };

      const allActors = [gerenteA, supervisorB, empA, empB, foreignEmployee];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      const empBSalaryCents = 1850000;
      const empBCurp = "SUPB900101HDFRRL01";
      const empBRfc = "SUPB900101AB1";

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyId, name: "CF06 Empresa Sucursales" },
          { id: foreignCompanyId, name: "AF01 Empresa Ajena" },
        ]);
        await tx.insert(branches).values([
          { id: branchAId, companyId, name: "Sucursal Norte", code: "NOR", active: true },
          { id: branchBId, companyId, name: "Sucursal Sur", code: "SUR", active: true },
          { id: foreignBranchId, companyId: foreignCompanyId, name: "AF01 Sucursal Ajena", code: "AJN", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.branchId,
            role: a.role,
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
        await tx.insert(employeeProfiles).values([
          {
            id: randomUUID(),
            userId: empA.id,
            employeeNumber: "EMP-A-01",
            position: "Cocinero A",
            department: "Cocina Norte",
            hireDate: new Date("2025-01-15"),
            employeeStatus: "ACTIVE",
            curp: "EMPA900101HDFRRL01",
            rfc: "EMPA900101AA1",
            createdBy: gerenteA.id,
          },
          {
            id: randomUUID(),
            userId: empB.id,
            employeeNumber: "EMP-B-01",
            position: "Mesero B",
            department: "Piso Sur",
            hireDate: new Date("2025-02-20"),
            employeeStatus: "ACTIVE",
            curp: empBCurp,
            rfc: empBRfc,
            createdBy: gerenteA.id,
          },
        ]);
        await tx.insert(employeeContracts).values([
          {
            id: randomUUID(),
            userId: empA.id,
            companyId,
            branchId: branchAId,
            contractNumber: "CTR-A-01",
            contractType: "INDETERMINATE",
            status: "ACTIVE",
            startDate: new Date("2025-01-15"),
            baseSalary: 1450000,
            createdBy: gerenteA.id,
          },
          {
            id: randomUUID(),
            userId: empB.id,
            companyId,
            branchId: branchBId,
            contractNumber: "CTR-B-01",
            contractType: "INDETERMINATE",
            status: "ACTIVE",
            startDate: new Date("2025-02-20"),
            baseSalary: empBSalaryCents,
            createdBy: gerenteA.id,
          },
        ]);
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

      console.info("AF-01 branch fixture", JSON.stringify({
        companies: [companyId, foreignCompanyId], branches: [branchAId, branchBId, foreignBranchId],
        actors: allActors.map(({ id, companyId, branchId, role }) => ({ id, companyId, branchId, role })),
      }));
      await provide({
        baseURL: server.baseURL,
        companyId,
        branchAId,
        branchBId,
        actors: { gerenteA, supervisorB, empA, empB, foreignEmployee },
        secrets: { empBSalaryCents, empBCurp, empBRfc },
        revokeUserSessions: async (userId: string) => {
          await database.owner.delete(sessions).where(eq(sessions.userId, userId));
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

test.describe.serial("CF-06 — Aceptación de perfiles de sucursal (GERENTE y SUPERVISOR)", () => {
  test("GERENTE (Sucursal A): lectura/escritura propia no vacía, rechazo de Sucursal B, error recuperable y logout", async ({ browser, branchEnv }) => {
    const ctx = await browser.newContext({ baseURL: branchEnv.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      await loginFaltantes(page, branchEnv.baseURL, branchEnv.actors.gerenteA);

      // 1. Lectura positiva no vacía de su sucursal (Norte), incluso si pide branchBId
      const listResp = await page.request.get(`${branchEnv.baseURL}/api/employees?branchId=${branchEnv.branchBId}`);
      expect(listResp.status()).toBe(200);
      const listJson = await listResp.json();
      expect(Array.isArray(listJson.data)).toBe(true);
      expect(listJson.data.length).toBeGreaterThan(0);
      const listRaw = JSON.stringify(listJson);
      expect(listRaw).toContain(branchEnv.actors.empA.email);
      expect(listRaw).not.toContain(branchEnv.actors.empB.email);
      expect(listRaw).not.toMatch(/sessionToken|password/i);

      // 2. Expediente propio de Sucursal A permitido
      const empAResp = await page.request.get(`${branchEnv.baseURL}/api/employees/${branchEnv.actors.empA.id}`);
      expect(empAResp.status()).toBe(200);
      expect(await empAResp.text()).toContain(branchEnv.actors.empA.name);

      // AF-02 / 19.4: prove the manager's own write and directory, not only denials.
      await page.goto(`${branchEnv.baseURL}/dashboard/employees`);
      await expect(page.getByText(branchEnv.actors.empA.name, { exact: true }).first()).toBeVisible();
      await expect(page.getByText(branchEnv.actors.empB.name, { exact: true })).toHaveCount(0);
      await expect(page.getByText(branchEnv.actors.foreignEmployee.name, { exact: true })).toHaveCount(0);
      const ownUpdate = await page.request.put(`${branchEnv.baseURL}/api/employees/${branchEnv.actors.empA.id}`, {
        data: { department: "AF02 Cocina Norte" },
      });
      expect(ownUpdate.status()).toBe(200);
      expect(await branchEnv.readEmployeeDepartment(branchEnv.actors.empA.id)).toBe("AF02 Cocina Norte");
      await page.reload();
      await expect(page.getByText("AF02 Cocina Norte", { exact: true }).first()).toBeVisible();
      const empty = await page.request.get(`${branchEnv.baseURL}/api/employees?search=${randomUUID()}`);
      expect(empty.status()).toBe(200);
      expect((await empty.json()).data).toEqual([]);
      const foreign = `${branchEnv.baseURL}/api/employees/${branchEnv.actors.foreignEmployee.id}`;
      expect([403, 404]).toContain((await page.request.get(foreign)).status());
      expect([403, 404]).toContain((await page.request.put(foreign, {
        data: { department: "AF02 Forbidden" },
      })).status());
      expect(await branchEnv.readEmployeeDepartment(branchEnv.actors.foreignEmployee.id)).toBeNull();
      expect((await page.request.get(`${branchEnv.baseURL}/dashboard/company`)).status()).toBe(403);

      // 3. Lectura y escritura en Sucursal B rechazadas (sin mutar BD)
      const empBRead = await page.request.get(`${branchEnv.baseURL}/api/employees/${branchEnv.actors.empB.id}`);
      expect(empBRead.status()).toBe(403);

      const empBPut = await page.request.put(`${branchEnv.baseURL}/api/employees/${branchEnv.actors.empB.id}`, {
        data: { department: "Hackeado" },
      });
      expect(empBPut.status()).toBe(403);
      expect(await branchEnv.readEmployeeDepartment(branchEnv.actors.empB.id)).toBe("Piso Sur");

      // 4. Acciones corporativas prohibidas para GERENTE
      expect(
        (
          await page.request.post(`${branchEnv.baseURL}/api/payroll/run`, {
            data: { startDate: "2026-11-01", endDate: "2026-11-15" },
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await page.request.post(`${branchEnv.baseURL}/api/finance/commission-rates`, {
            data: { channel: "uber", rateBps: 2500, effectiveFrom: "2026-11-01" },
          })
        ).status(),
      ).toBe(403);

      // 5. Error recuperable (400) deja sesión intacta y sin efectos indebidos
      const badCashFlow = await page.request.put(`${branchEnv.baseURL}/api/finance/cash-flow/assumptions`, {
        data: { openingBalanceCents: "no-es-numero" },
      });
      expect(badCashFlow.status()).toBe(400);
      expect((await page.request.get(`${branchEnv.baseURL}/api/employees`)).status()).toBe(200);

      // 6. Logout real (con Origin del navegador) revoca acceso en API y UI
      const signOutStatus = await page.evaluate(async () => {
        const res = await fetch("/api/auth/sign-out", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
          credentials: "include",
        });
        return res.status;
      });
      expect(signOutStatus).toBe(200);
      expect((await page.request.get(`${branchEnv.baseURL}/api/employees`)).status()).toBe(401);
      await page.goto(`${branchEnv.baseURL}/dashboard`);
      await expect(page).toHaveURL(/\/sign-in/);
    } finally {
      await ctx.close();
    }
  });

  test("SUPERVISOR (Sucursal B): lectura propia no vacía con redacción de salarios/PII, rechazo de Sucursal A y revocación de sesión", async ({ browser, branchEnv }) => {
    const ctx = await browser.newContext({ baseURL: branchEnv.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      await loginFaltantes(page, branchEnv.baseURL, branchEnv.actors.supervisorB);

      // 1. Listado de sucursal propia no vacío, sin fuga de Sucursal A y sin salarios
      const listResp = await page.request.get(`${branchEnv.baseURL}/api/employees?branchId=${branchEnv.branchAId}`);
      expect(listResp.status()).toBe(200);
      const listJson = await listResp.json();
      expect(Array.isArray(listJson.data)).toBe(true);
      expect(listJson.data.length).toBeGreaterThan(0);
      const listRaw = JSON.stringify(listJson);
      expect(listRaw).toContain(branchEnv.actors.empB.email);
      expect(listRaw).not.toContain(branchEnv.actors.empA.email);
      expect(listRaw).not.toContain(branchEnv.actors.foreignEmployee.email);
      expect(listRaw).not.toContain(String(branchEnv.secrets.empBSalaryCents));
      expect(listRaw).not.toContain(branchEnv.secrets.empBCurp);
      expect(listRaw).not.toContain(branchEnv.secrets.empBRfc);
      expect(listRaw).not.toMatch(/sessionToken|password/i);

      // AF-01 / 19.3: real UI, an empty search and another tenant are distinct cases.
      await page.goto(`${branchEnv.baseURL}/dashboard/employees`);
      await expect(page.getByText(branchEnv.actors.empB.name, { exact: true }).first()).toBeVisible();
      await expect(page.getByText(branchEnv.actors.empA.name, { exact: true })).toHaveCount(0);
      await expect(page.getByText(branchEnv.actors.foreignEmployee.name, { exact: true })).toHaveCount(0);
      const empty = await page.request.get(`${branchEnv.baseURL}/api/employees?search=${randomUUID()}`);
      expect(empty.status()).toBe(200);
      expect((await empty.json()).data).toEqual([]);
      const foreign = `${branchEnv.baseURL}/api/employees/${branchEnv.actors.foreignEmployee.id}`;
      expect([403, 404]).toContain((await page.request.get(foreign)).status());
      expect([403, 404]).toContain((await page.request.put(foreign, {
        data: { department: "AF01 Forbidden" },
      })).status());
      expect(await branchEnv.readEmployeeDepartment(branchEnv.actors.foreignEmployee.id)).toBeNull();
      const forbiddenPage = await page.request.get(`${branchEnv.baseURL}/dashboard/company`);
      expect(forbiddenPage.status()).toBe(403);
      expect(await forbiddenPage.text()).toContain("403 · Acceso denegado");

      // 2. Detalle de empleado propio con includeSalary=true&includeContracts=true: PII/salario redactado
      const empBResp = await page.request.get(
        `${branchEnv.baseURL}/api/employees/${branchEnv.actors.empB.id}?includeSalary=true&includeContracts=true`,
      );
      expect(empBResp.status()).toBe(200);
      const empBRaw = await empBResp.text();
      expect(empBRaw).toContain(branchEnv.actors.empB.name);
      expect(empBRaw).not.toContain(String(branchEnv.secrets.empBSalaryCents));
      expect(empBRaw).not.toContain(branchEnv.secrets.empBCurp);
      expect(empBRaw).not.toContain(branchEnv.secrets.empBRfc);

      // 3. Lectura de Sucursal A rechazada
      expect((await page.request.get(`${branchEnv.baseURL}/api/employees/${branchEnv.actors.empA.id}`)).status()).toBe(403);

      // 4. Escrituras fuera de facultad para SUPERVISOR rechazadas (sin mutar BD)
      expect(
        (
          await page.request.put(`${branchEnv.baseURL}/api/employees/${branchEnv.actors.empB.id}`, {
            data: { department: "IntentoSupervisor" },
          })
        ).status(),
      ).toBe(403);
      expect(await branchEnv.readEmployeeDepartment(branchEnv.actors.empB.id)).toBe("Piso Sur");

      expect(
        (
          await page.request.put(`${branchEnv.baseURL}/api/finance/cash-flow/assumptions`, {
            data: { openingBalanceCents: 100000 },
          })
        ).status(),
      ).toBe(403);

      expect(
        (
          await page.request.post(`${branchEnv.baseURL}/api/payroll/run`, {
            data: { startDate: "2026-11-01", endDate: "2026-11-15" },
          })
        ).status(),
      ).toBe(403);

      // 5. Revocación de sesión en servidor bloquea inmediatamente cualquier acceso posterior
      await branchEnv.revokeUserSessions(branchEnv.actors.supervisorB.id);
      const afterRevoke = await page.request.get(`${branchEnv.baseURL}/api/employees`);
      expect(afterRevoke.status()).toBe(401);
      expect(await afterRevoke.text()).not.toContain(branchEnv.actors.empB.email);
      await loginFaltantes(page, branchEnv.baseURL, branchEnv.actors.supervisorB);
      expect((await page.request.get(`${branchEnv.baseURL}/api/employees`)).status()).toBe(200);
    } finally {
      await ctx.close();
    }
  });
});
