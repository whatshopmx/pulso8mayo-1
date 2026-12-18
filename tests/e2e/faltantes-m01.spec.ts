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
  configChangeLogs,
  tenantOperatingConfig,
  users,
} from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";
import { loginFaltantes } from "../support/faltantes-auth";

type M01Actor = {
  id: string;
  accountId: string;
  companyId: string;
  branchId: string | null;
  role: "OWNER" | "GERENTE" | "EMPLEADO" | "ADMIN";
  functionalProfile?: "FINANZAS";
  email: string;
  password: string;
};

type M01Env = {
  baseURL: string;
  companyAId: string;
  companyBId: string;
  branchA1Id: string;
  branchA1InviteToken: string;
  actors: {
    ownerA: M01Actor;
    gerenteA: M01Actor;
    empA: M01Actor;
    ownerB: M01Actor;
    finanzasA: M01Actor;
  };
  readOperatingConfig: (companyId: string) => Promise<{
    purchasingStructure: string | null;
    managerAuthLimitCents: number | null;
    foodCostTargetPercent: string | null;
    vatRatePercent: string | null;
    payrollStateTaxPercent: string | null;
    laborOverrides: unknown;
  } | null>;
  countConfigChangeLogs: (companyId: string) => Promise<number>;
  readCompanyCap: (companyId: string) => Promise<number | null>;
  setAuditFailure: (enabled: boolean) => Promise<void>;
  seedLegacyHistory: () => Promise<void>;
  seedLegacyImssHistory: () => Promise<string>;
  readConfigChangeLogs: (companyId: string) => Promise<Array<{
    companyId: string; userId: string; fieldName: string;
    oldValue: unknown; newValue: unknown; performedAt: Date; reason: string | null;
  }>>;
  readCompanyRow: (companyId: string) => Promise<{ name: string; taxId: string | null } | null>;
  readBranchRow: (branchId: string) => Promise<{
    name: string; active: boolean | null; companyId: string; address: string | null;
    managerId: string | null; operatingHours: unknown; location: unknown;
    ownershipType: string; franchiseeUserId: string | null; imssRegistroPatronal: string | null;
  } | null>;
  readUserRow: (email: string) => Promise<{
    id: string; companyId: string | null; branchId: string | null;
    role: string | null; emailVerified: boolean | null; name: string | null;
    whatsappPhone: string | null;
  } | null>;
  seedUnverifiedUser: () => Promise<{ id: string; email: string; password: string }>;
  seedJoinScenario: () => Promise<{ activeBranchId: string; activeEmpToken: string; activeMgrToken: string; inactiveToken: string }>;
};

const test = base.extend<object, { m01Env: M01Env }>({
  m01Env: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-08 requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-08 refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // Current branches projection, restricted to this disposable 0158 fixture.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      // Only operating-config columns from reviewed 0191/0195/0199 are needed here.
      // Do not install the unrelated shortfalls tables/policies from 0195.
      await database.owner.execute(sql`
        ALTER TABLE tenant_operating_config
          ADD COLUMN IF NOT EXISTS labor_overrides jsonb,
          ADD COLUMN IF NOT EXISTS sale_shortfall_policy text DEFAULT 'BLOCK',
          ADD COLUMN IF NOT EXISTS sales_mix_cadence text DEFAULT 'DAILY'
      `);
      await database.owner.execute(sql`CREATE TABLE IF NOT EXISTS user_functional_profiles (
        user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        company_id uuid NOT NULL, profile text NOT NULL, updated_at timestamptz DEFAULT now()
      )`);
      const companyAId = randomUUID();
      const companyBId = randomUUID();
      const branchA1Id = randomUUID();
      const branchA1InviteToken = randomUUID();
      const now = new Date();

      const makeActor = (
        label: string,
        companyId: string,
        branchId: string | null,
        role: M01Actor["role"],
      ): M01Actor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          branchId,
          role,
          email: `cf08-${label}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
        };
      };

      const ownerA = makeActor("owner-a", companyAId, null, "OWNER");
      const finanzasA: M01Actor = { ...makeActor("finanzas", companyAId, null, "ADMIN"), functionalProfile: "FINANZAS" };
      const gerenteA = makeActor("gerente-a", companyAId, branchA1Id, "GERENTE");
      const empA = makeActor("emp-a", companyAId, branchA1Id, "EMPLEADO");
      const ownerB = makeActor("owner-b", companyBId, null, "OWNER");

      const allActors = [ownerA, gerenteA, empA, ownerB, finanzasA];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF08 Grupo A" },
          { id: companyBId, name: "CF08 Grupo B (Vacío)" },
        ]);
        // Company A starts with 1 branch; Company B intentionally starts with 0 branches (empty case)
        await tx.insert(branches).values({
          id: branchA1Id,
          companyId: companyAId,
          name: "Sucursal Matriz A",
          code: "MAT",
          inviteToken: branchA1InviteToken,
          active: true,
        });
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.branchId,
            role: a.role,
            email: a.email,
            name: `CF08 ${a.role}`,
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
        await tx.execute(sql`INSERT INTO user_functional_profiles (user_id, company_id, profile)
          VALUES (${finanzasA.id}, ${companyAId}::uuid, 'FINANZAS')`);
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

      console.info("AF-04 M01 fixture", JSON.stringify({
        companies: [companyAId, companyBId], branches: [branchA1Id],
        actors: allActors.map(({ id, companyId, branchId, role }) => ({ id, companyId, branchId, role })),
      }));
      await provide({
        baseURL: server.baseURL,
        companyAId,
        companyBId,
        branchA1Id,
        branchA1InviteToken,
        actors: { ownerA, gerenteA, empA, ownerB, finanzasA },
        readOperatingConfig: async (companyId: string) => {
          const rows = await database.owner
            .select({
              purchasingStructure: tenantOperatingConfig.purchasingStructure,
              managerAuthLimitCents: tenantOperatingConfig.managerAuthLimitCents,
              foodCostTargetPercent: tenantOperatingConfig.foodCostTargetPercent,
              vatRatePercent: tenantOperatingConfig.vatRatePercent,
              payrollStateTaxPercent: tenantOperatingConfig.payrollStateTaxPercent,
              laborOverrides: tenantOperatingConfig.laborOverrides,
            })
            .from(tenantOperatingConfig)
            .where(eq(tenantOperatingConfig.companyId, companyId));
          return rows[0] ?? null;
        },
        countConfigChangeLogs: async (companyId: string) => {
          const rows = await database.owner
            .select({ id: configChangeLogs.id })
            .from(configChangeLogs)
            .where(eq(configChangeLogs.companyId, companyId));
          return rows.length;
        },
        readCompanyCap: async (companyId: string) => {
          const [row] = await database.owner.select({ cap: companies.courtesyWasteMonthlyCapCents })
            .from(companies).where(eq(companies.id, companyId));
          return row?.cap ?? null;
        },
        setAuditFailure: async (enabled: boolean) => {
          // Only this disposable fixture owns these objects.
          if (enabled) {
            await database.owner.execute(sql`CREATE OR REPLACE FUNCTION af05_reject_config_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic config audit failure'; END $$`);
            await database.owner.execute(sql`CREATE TRIGGER af05_fail_config_audit BEFORE INSERT ON config_change_logs FOR EACH ROW EXECUTE FUNCTION af05_reject_config_audit()`);
          } else {
            await database.owner.execute(sql`DROP TRIGGER IF EXISTS af05_fail_config_audit ON config_change_logs`);
            await database.owner.execute(sql`DROP FUNCTION IF EXISTS af05_reject_config_audit()`);
          }
        },
        seedLegacyHistory: async () => {
          await database.owner.insert(configChangeLogs).values({ companyId: companyAId, userId: ownerA.id,
            fieldName: "managerAuthLimitCents", oldValue: 50000, newValue: 100000, reason: null,
            performedAt: new Date(Date.now() - 86_400_000) });
        },
        seedLegacyImssHistory: async () => {
          await database.owner.insert(configChangeLogs).values({companyId:companyAId,userId:ownerA.id,
            fieldName:"branches.imssRegistroPatronal",oldValue:{},newValue:{branchId:branchA1Id,registroPatronal:null,inviteToken:"HIDDEN_HISTORY_TOKEN"},
            reason:null,performedAt:new Date(Date.now()-86_400_000)});
          const emptyId=randomUUID();await database.owner.insert(branches).values({id:emptyId,companyId:companyAId,name:"A Sucursal sin historial IMSS"});return emptyId;
        },
        readConfigChangeLogs: async (companyId: string) => database.owner.select({
          companyId: configChangeLogs.companyId, userId: configChangeLogs.userId,
          fieldName: configChangeLogs.fieldName, oldValue: configChangeLogs.oldValue,
          newValue: configChangeLogs.newValue, performedAt: configChangeLogs.performedAt,
          reason: configChangeLogs.reason,
        }).from(configChangeLogs).where(eq(configChangeLogs.companyId, companyId)),
        readCompanyRow: async (companyId: string) => {
          const rows = await database.owner.select({ name: companies.name, taxId: companies.taxId })
            .from(companies).where(eq(companies.id, companyId));
          return rows[0] ?? null;
        },
        readBranchRow: async (branchId: string) => {
          const rows = await database.owner
            .select({ name: branches.name, active: branches.active, companyId: branches.companyId,
              ownershipType: branches.ownershipType, franchiseeUserId: branches.franchiseeUserId,
              address: branches.address, managerId: branches.managerId, imssRegistroPatronal: branches.imssRegistroPatronal,
              operatingHours: branches.operatingHours, location: branches.location })
            .from(branches)
            .where(eq(branches.id, branchId));
          return rows[0] ?? null;
        },
        readUserRow: async (email: string) => {
          const rows = await database.owner
            .select({
              id: users.id,
              companyId: users.companyId,
              branchId: users.branchId,
              role: users.role,
              emailVerified: users.emailVerified,
              name: users.name,
              whatsappPhone: users.whatsappPhone,
            })
            .from(users)
            .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`);
          return rows[0] ?? null;
        },
        seedUnverifiedUser: async () => {
          const id = randomUUID();
          const email = `cf08-unverified-${id}@example.invalid`;
          const password = `Synthetic-${randomUUID()}`;
          const passwordHash = await hashPassword(password);
          const createdAt = new Date();
          await database.owner.transaction(async (tx) => {
            await tx.insert(users).values({
              id,
              email,
              name: "Invitado Sin Verificar",
              role: "EMPLEADO",
              emailVerified: false,
              createdAt,
              updatedAt: createdAt,
            });
            await tx.insert(account).values({
              id: randomUUID(),
              userId: id,
              accountId: id,
              providerId: "credential",
              password: passwordHash,
              createdAt,
              updatedAt: createdAt,
            });
          });
          return { id, email, password };
        },
        seedJoinScenario: async () => {
          const activeBranchId = randomUUID();
          const inactiveBranchId = randomUUID();
          const activeEmpToken = randomUUID();
          const activeMgrToken = randomUUID();
          const inactiveToken = randomUUID();
          await database.owner.insert(branches).values([
            { id: activeBranchId, companyId: companyAId, name: "Sucursal Join Activa", inviteToken: activeEmpToken, managerInviteToken: activeMgrToken, active: true },
            { id: inactiveBranchId, companyId: companyAId, name: "Sucursal Join Inactiva", inviteToken: inactiveToken, active: false },
          ]);
          return { activeBranchId, activeEmpToken, activeMgrToken, inactiveToken };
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

test.describe.serial("CF-08 — Aceptación M01: Organización y configuración del grupo (01.01–01.06)", () => {
  test("01.01/01.05/01.06: Operating Config (normal, error/recuperación, persistencia SQL, idempotencia y audit trail) + 01.02 Sucursales CRUD", async ({ browser, m01Env }) => {
    const ctxOwner = await browser.newContext({ baseURL: m01Env.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctxOwner.newPage();
      await loginFaltantes(page, m01Env.baseURL, m01Env.actors.ownerA);

      // A missing root route must not count as a working organization page.
      const configPage = await page.goto(`${m01Env.baseURL}/dashboard/company/operating-config`);
      expect(configPage?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Modelo Operativo del Grupo" })).toBeVisible();

      // 01.05 — Caso inicial/vacío
      const initialCfg = await page.request.get(`${m01Env.baseURL}/api/company/operating-config`);
      expect(initialCfg.status()).toBe(200);
      const initialConfigData = (await initialCfg.json()).data;
      const missingReason = await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, {
        data: { managerAuthLimitCents: 333333 },
      });
      console.log("AF-05 reason guard", missingReason.status());
      expect(missingReason.status()).toBe(400);
      const emptyHistory = await page.request.get(`${m01Env.baseURL}/api/company/operating-config/history`);
      expect(emptyHistory.status()).toBe(200);
      expect((await emptyHistory.json()).data).toEqual([]);

      // 01.05 — Errores recuperables (payload vacío y semáforo invertido) sin mutar BD
      expect((await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, { data: {} })).status()).toBe(400);
      expect(
        (
          await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, {
            data: { foodCostTargetPercent: 40, foodCostWarnPercent: 30 },
          })
        ).status(),
      ).toBe(400);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(0);

      const initialPersistedConfig = await m01Env.readOperatingConfig(m01Env.companyAId);
      const initialCap = await m01Env.readCompanyCap(m01Env.companyAId);
      await m01Env.setAuditFailure(true);
      try {
        const failedSave = await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, {
          data: { managerAuthLimitCents: 333333, courtesyWasteMonthlyCapCents: 123456, reason: "Prueba de rollback ante fallo de historial" },
        });
        const afterFailure = {
          config: await m01Env.readOperatingConfig(m01Env.companyAId),
          cap: await m01Env.readCompanyCap(m01Env.companyAId),
          logs: await m01Env.countConfigChangeLogs(m01Env.companyAId),
        };
        console.log("AF-05 atomic audit failure", JSON.stringify({ status: failedSave.status(), ...afterFailure }));
        expect(failedSave.status()).toBe(500);
        expect(afterFailure).toEqual({ config: initialPersistedConfig, cap: initialCap, logs: 0 });
        const recoveredRead = await page.request.get(`${m01Env.baseURL}/api/company/operating-config`);
        expect(recoveredRead.status()).toBe(200);
        expect((await recoveredRead.json()).data.managerAuthLimitCents).toBe(initialConfigData.managerAuthLimitCents);
      } finally { await m01Env.setAuditFailure(false); }

      // 01.05 + 01.06 — Escritura válida, persistencia SQL y auditoría de cambios
      const validPayload = {
        reason: "Revisión de parámetros del grupo AF-05",
        purchasingStructure: "CENTRALIZADA",
        foodCostTargetPercent: 28,
        foodCostWarnPercent: 33,
        managerAuthLimitCents: 250000,
        vatRatePercent: 8,
        payrollStateTaxPercent: 1.75,
        courtesyWasteMonthlyCapCents: 123456,
      };
      const changeStartedAt = Date.now();
      const putOk = await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, { data: validPayload });
      expect(putOk.status()).toBe(200);

      const persisted = await m01Env.readOperatingConfig(m01Env.companyAId);
      expect(persisted?.purchasingStructure).toBe("CENTRALIZADA");
      expect(persisted?.managerAuthLimitCents).toBe(250000);
      expect(Number(persisted?.foodCostTargetPercent)).toBe(28);
      expect(Number(persisted?.vatRatePercent)).toBe(8);
      expect(Number(persisted?.payrollStateTaxPercent)).toBe(1.75);
      expect(await m01Env.readCompanyCap(m01Env.companyAId)).toBe(123456);

      const logCountAfterFirst = await m01Env.countConfigChangeLogs(m01Env.companyAId);
      expect(logCountAfterFirst).toBeGreaterThan(0);
      const configHistory = await m01Env.readConfigChangeLogs(m01Env.companyAId);
      const managerLimitChanges = configHistory.filter(log => log.fieldName === "managerAuthLimitCents");
      expect(managerLimitChanges).toHaveLength(1);
      expect(managerLimitChanges[0]).toMatchObject({
        companyId: m01Env.companyAId, userId: m01Env.actors.ownerA.id,
        oldValue: initialConfigData.managerAuthLimitCents, newValue: 250000,
      });
      for (const log of configHistory) {
        expect(log.reason).toBe(validPayload.reason);
        expect(log.userId).toBe(m01Env.actors.ownerA.id);
        expect(log.performedAt.getTime()).toBeGreaterThanOrEqual(changeStartedAt - 1000);
        expect(log.performedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
      }
      expect(await m01Env.readConfigChangeLogs(m01Env.companyBId)).toEqual([]);

      // Idempotencia: repetir el mismo PUT no duplica filas en config_change_logs
      const putRepeat = await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, { data: validPayload });
      expect(putRepeat.status()).toBe(200);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(logCountAfterFirst);

      // 01.06 — Endpoint de audit logs responde 200 acotado a la empresa
      expect((await page.request.get(`${m01Env.baseURL}/api/audit/logs`)).status()).toBe(200);

      // AF-04: capture existing company fields through the real UI/API boundary.
      await page.getByRole("link", { name: "Datos generales de la empresa" }).click();
      await expect(page.getByRole("heading", { name: "Empresa", exact: true })).toBeVisible();
      await expect(page.getByLabel("Nombre de la empresa", { exact: true })).toHaveValue("CF08 Grupo A");
      await expect(page.getByLabel("RFC (opcional)", { exact: true })).toHaveValue("");
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.getByLabel("Nombre de la empresa", { exact: true })).toBeVisible();
        const overflow = await page.locator("form").evaluate(form => form.scrollWidth > form.clientWidth);
        expect(overflow).toBe(false);
        if (width === 320 || width === 1440) await page.screenshot({ path: `.tmp/af04-company-${width}.png`, fullPage: true });
      }
      await page.getByLabel("Nombre de la empresa", { exact: true }).focus();
      await page.keyboard.press("Tab");
      await expect(page.getByLabel("RFC (opcional)", { exact: true })).toBeFocused();
      expect((await page.request.put(`${m01Env.baseURL}/api/company`, { data: {} })).status()).toBe(400);
      const missingProfileReason = await page.request.put(`${m01Env.baseURL}/api/company`, { data: { name:"Cambio sin motivo" } });
      console.log("AF-05 company reason guard", missingProfileReason.status());
      expect(missingProfileReason.status()).toBe(400);
      const emptyCompanyHistory = await page.request.get(`${m01Env.baseURL}/api/company/history`);
      expect(emptyCompanyHistory.status()).toBe(200); expect((await emptyCompanyHistory.json()).data).toEqual([]);
      await page.getByLabel("Nombre de la empresa", { exact: true }).fill("AF04 Grupo A");
      await page.getByLabel("RFC (opcional)", { exact: true }).fill("GRA010101AB1");
      await page.getByRole("button", { name: "Guardar datos", exact: true }).click();
      const reasonInput = page.getByLabel("Motivo del cambio de empresa", { exact:true });
      await expect(reasonInput).toBeFocused();
      await expect(page.getByText("Explica el motivo con al menos 4 caracteres.", {exact:true})).toBeVisible();
      const profileReason = "Actualizar datos generales de empresa AF-05";
      await reasonInput.fill(`  ${profileReason}  `);
      const companyBefore = await m01Env.readCompanyRow(m01Env.companyAId);
      const logsBefore = await m01Env.countConfigChangeLogs(m01Env.companyAId);
      await m01Env.setAuditFailure(true);
      try {
        const [failed] = await Promise.all([
          page.waitForResponse(response => response.url().endsWith("/api/company") && response.request().method()==="PUT"),
          page.getByRole("button", {name:"Guardar datos",exact:true}).click(),
        ]);
        expect(failed.status()).toBe(500);
        await expect(page.getByRole("alert").filter({hasText:/\S/}).first()).toBeVisible();
        await expect(reasonInput).toHaveValue(`  ${profileReason}  `);
        expect(await m01Env.readCompanyRow(m01Env.companyAId)).toEqual(companyBefore);
        expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(logsBefore);
      } finally { await m01Env.setAuditFailure(false); }
      await page.getByRole("button", { name: "Guardar datos", exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: "Datos de empresa guardados." })).toBeVisible();
      expect(await m01Env.readCompanyRow(m01Env.companyAId)).toEqual({ name: "AF04 Grupo A", taxId: "GRA010101AB1" });
      await expect(reasonInput).toHaveValue("");
      const profileLogs = (await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(log=>log.fieldName.startsWith("company."));
      expect(profileLogs).toHaveLength(2);
      expect(profileLogs).toEqual(expect.arrayContaining([
        expect.objectContaining({companyId:m01Env.companyAId,userId:m01Env.actors.ownerA.id,fieldName:"company.name",oldValue:companyBefore?.name,newValue:"AF04 Grupo A",reason:profileReason}),
        expect.objectContaining({fieldName:"company.taxId",oldValue:companyBefore?.taxId,newValue:"GRA010101AB1",reason:profileReason}),
      ]));
      await expect(page.locator("#company-history li").filter({hasText:profileReason})).toHaveCount(2);
      expect((await page.request.put(`${m01Env.baseURL}/api/company`, {data:{name:"AF04 Grupo A",taxId:"GRA010101AB1",reason:"Reintento sin cambios de datos"}})).status()).toBe(200);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(logsBefore+2);
      const parallelProfiles = await Promise.all(["Nombre paralelo A","Nombre paralelo B"].map(name=>
        page.request.put(`${m01Env.baseURL}/api/company`, {data:{name,reason:"Prueba de edición paralela de empresa"}})));
      expect(parallelProfiles.map(response=>response.status())).toEqual([200,200]);
      const parallelNames=(await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(log=>log.reason==="Prueba de edición paralela de empresa");
      expect(parallelNames).toHaveLength(2);
      const firstName=parallelNames.find(log=>log.oldValue==="AF04 Grupo A")!;
      const secondName=parallelNames.find(log=>log.oldValue===firstName.newValue)!;
      expect((await m01Env.readCompanyRow(m01Env.companyAId))?.name).toBe(secondName.newValue);
      expect(secondName.performedAt.getTime()).toBeGreaterThanOrEqual(firstName.performedAt.getTime());
      console.log("AF-05 concurrent company history",JSON.stringify(parallelNames));
      expect((await page.request.put(`${m01Env.baseURL}/api/company`,{data:{name:"AF04 Grupo A",reason:"Restaurar nombre tras prueba paralela"}})).status()).toBe(200);
      await page.reload();
      await expect(page.getByLabel("RFC (opcional)", { exact: true })).toHaveValue("GRA010101AB1");
      await expect(page.locator("#company-history li").filter({hasText:profileReason})).toHaveCount(2);
      await page.route("**/api/company/history", route=>route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({success:false,error:{message:"Fallo sintético de historial de empresa"}})}),{times:1});
      await page.getByRole("button",{name:"Actualizar historial",exact:true}).click();
      await expect(page.locator("#company-history").getByRole("alert")).toContainText("Fallo sintético de historial de empresa");
      await page.getByRole("button",{name:"Reintentar historial",exact:true}).click();
      await expect(page.locator("#company-history li").filter({hasText:profileReason})).toHaveCount(2);
      for(const width of [320,768,1024,1440]) {
        await page.setViewportSize({width,height:900});
        expect(await page.locator("#company-history").evaluate(element=>element.scrollWidth>element.clientWidth)).toBe(false);
        await page.locator("#company-history").scrollIntoViewIfNeeded();
        if(width===320||width===1440)await page.screenshot({path:`.tmp/af05-company-history-${width}.png`});
      }

      // 01.02 — Sucursales CRUD real + error + soft-delete SQL
      expect((await page.request.post(`${m01Env.baseURL}/api/branches`, { data: {} })).status()).toBe(400);
      const missingBranchReason=await page.request.post(`${m01Env.baseURL}/api/branches`,{data:{name:"Alta sin motivo"}});
      console.log("AF-05 branch reason guard",missingBranchReason.status());expect(missingBranchReason.status()).toBe(400);
      expect((await page.request.post(`${m01Env.baseURL}/api/branches`, {
        data: { name: "Responsable ajeno", managerId: m01Env.actors.ownerB.id,reason:"Prueba de responsable ajeno",requestId:randomUUID() },
      })).status()).toBe(400);
      const afterInvalidManager = await page.request.get(`${m01Env.baseURL}/api/branches`);
      expect(afterInvalidManager.status()).toBe(200);
      expect((await afterInvalidManager.json()).data.map((branch: { id: string }) => branch.id)).toEqual([m01Env.branchA1Id]);

      const createBranch = await page.request.post(`${m01Env.baseURL}/api/branches`, {
        data: { name: "Sucursal Polanco", code: "POL", address: "Masaryk 100", reason:"Alta de sucursal Polanco",requestId:randomUUID(),
          managerId: m01Env.actors.gerenteA.id,
          location: { latitude: 19.43, longitude: -99.13 },
          operatingHours: { monday: { open: "09:00", close: "18:00", isOpen: true } } },
      });
      expect(createBranch.status()).toBe(201);
      const createdJson = await createBranch.json();
      const newBranchId = createdJson.data?.id as string;
      expect(newBranchId).toBeTruthy();

      const rowCreated = await m01Env.readBranchRow(newBranchId);
      expect(rowCreated?.name).toBe("Sucursal Polanco");
      expect(rowCreated?.active).toBe(true);
      expect(rowCreated?.companyId).toBe(m01Env.companyAId);
      expect(rowCreated?.address).toBe("Masaryk 100");
      expect(rowCreated?.managerId).toBe(m01Env.actors.gerenteA.id);
      expect(rowCreated?.location).toEqual({ latitude: 19.43, longitude: -99.13 });
      expect(rowCreated?.operatingHours).toEqual({ monday: { open: "09:00", close: "18:00", isOpen: true } });
      const foreignManager = await page.request.patch(`${m01Env.baseURL}/api/branches/${newBranchId}`, {
        data: { managerId: m01Env.actors.ownerB.id,reason:"Prueba de gerente de otra empresa" },
      });
      expect([400, 403]).toContain(foreignManager.status());
      expect((await m01Env.readBranchRow(newBranchId))?.managerId).toBe(m01Env.actors.gerenteA.id);
      const branchesPage = await page.goto(`${m01Env.baseURL}/dashboard/company/branches`);
      expect(branchesPage?.status()).toBe(200);
      await expect(page.getByText("Sucursal Polanco", { exact: true }).first()).toBeVisible();

      const patchBranch = await page.request.patch(`${m01Env.baseURL}/api/branches/${newBranchId}`, {
        data: { name: "Sucursal Polanco VIP",reason:"Cambio de nombre de sucursal" },
      });
      expect(patchBranch.status()).toBe(200);
      expect((await m01Env.readBranchRow(newBranchId))?.name).toBe("Sucursal Polanco VIP");
      await page.reload();
      await expect(page.getByText("Sucursal Polanco VIP", { exact: true }).first()).toBeVisible();

      const delBranch = await page.request.delete(`${m01Env.baseURL}/api/branches/${newBranchId}`,{data:{reason:"Baja lógica de sucursal Polanco"}});
      expect(delBranch.status()).toBe(200);
      expect((await m01Env.readBranchRow(newBranchId))?.active).toBe(false);

      const parallelSaves = await Promise.all([111111, 222222].map(managerAuthLimitCents =>
        page.request.put(`${m01Env.baseURL}/api/company/operating-config`, { data: { managerAuthLimitCents, reason: "Prueba de guardados paralelos AF-05" } })));
      expect(parallelSaves.map(response => response.status())).toEqual([200, 200]);
      const parallelHistory = (await m01Env.readConfigChangeLogs(m01Env.companyAId))
        .filter(log => log.fieldName === "managerAuthLimitCents" && [111111, 222222].includes(Number(log.newValue)));
      expect(parallelHistory).toHaveLength(2);
      const firstChange = parallelHistory.find(log => log.oldValue === 250000);
      expect(firstChange).toBeDefined();
      const secondChange = parallelHistory.find(log => log.oldValue === firstChange!.newValue);
      expect(secondChange).toBeDefined();
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(secondChange!.newValue);
      expect(secondChange!.performedAt.getTime()).toBeGreaterThanOrEqual(firstChange!.performedAt.getTime());
      console.log("AF-05 concurrent config history", JSON.stringify(parallelHistory));
      expect((await page.request.put(`${m01Env.baseURL}/api/company/operating-config`, {
        data: { managerAuthLimitCents: 250000, reason: "Restaurar límite tras prueba de concurrencia" },
      })).status()).toBe(200);
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(250000);
    } finally {
      await ctxOwner.close();
    }
  });

  test("01.02/01.03/01.04/01.05: Permisos negativos (GERENTE, EMPLEADO) y aislamiento/vacío entre empresas (OWNER_B)", async ({ browser, m01Env }) => {
    const ctxFinance = await browser.newContext({ baseURL: m01Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxGerente = await browser.newContext({ baseURL: m01Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxEmp = await browser.newContext({ baseURL: m01Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxOwnerB = await browser.newContext({ baseURL: m01Env.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      // GERENTE: lee operating-config y solo su sucursal sin managerInviteToken; NO escribe config ni sucursales
      const pageG = await ctxGerente.newPage();
      await loginFaltantes(pageG, m01Env.baseURL, m01Env.actors.gerenteA);
      const gDetail=await pageG.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`);
      expect(gDetail.status()).toBe(200);expect((await gDetail.json()).data).not.toHaveProperty("managerInviteToken");
      expect((await pageG.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}/history`)).status()).toBe(403);
      expect((await pageG.request.get(`${m01Env.baseURL}/api/company/history`)).status()).toBe(403);
      expect((await pageG.request.put(`${m01Env.baseURL}/api/company`, { data: { name: "Forbidden" } })).status()).toBe(403);

      expect((await pageG.request.get(`${m01Env.baseURL}/api/company/operating-config`)).status()).toBe(200);
      expect((await pageG.request.get(`${m01Env.baseURL}/api/company/operating-config/history`)).status()).toBe(200);
      expect(
        (
          await pageG.request.put(`${m01Env.baseURL}/api/company/operating-config`, {
            data: { managerAuthLimitCents: 999999 },
          })
        ).status(),
      ).toBe(403);
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(250000);

      const gBranches = await pageG.request.get(`${m01Env.baseURL}/api/branches`);
      expect(gBranches.status()).toBe(200);
      const gBranchesJson = await gBranches.json();
      expect(gBranchesJson.data).toHaveLength(1);
      expect(gBranchesJson.data[0].id).toBe(m01Env.branchA1Id);
      expect(gBranchesJson.data[0]).not.toHaveProperty("managerInviteToken");

      expect((await pageG.request.post(`${m01Env.baseURL}/api/branches`, { data: { name: "Ilegal", code: "ILG" } })).status()).toBe(403);
      expect((await pageG.request.patch(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`, { data: { name: "Hack" } })).status()).toBe(403);
      expect((await pageG.request.delete(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`)).status()).toBe(403);

      // EMPLEADO: denegado en operating-config (GET/PUT) y creación de sucursal
      const pageE = await ctxEmp.newPage();
      const pageF = await ctxFinance.newPage();
      await loginFaltantes(pageF, m01Env.baseURL, m01Env.actors.finanzasA);
      const financeCompanyPage = await pageF.goto(`${m01Env.baseURL}/dashboard/company`);
      expect(financeCompanyPage?.status()).toBe(403);
      await expect(pageF.getByText("403 · Acceso denegado", { exact: true })).toBeVisible();
      const financeCompanyRead = await pageF.request.get(`${m01Env.baseURL}/api/company`);
      const fBranches=await pageF.request.get(`${m01Env.baseURL}/api/branches`);
      expect(fBranches.status()).toBe(200);expect(JSON.stringify((await fBranches.json()).data)).not.toMatch(/inviteToken|managerInviteToken/);
      const fBranch=await pageF.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`);
      expect(fBranch.status()).toBe(200);expect(JSON.stringify((await fBranch.json()).data)).not.toMatch(/inviteToken|managerInviteToken/);
      expect((await pageF.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}/history`)).status()).toBe(403);
      expect((await pageF.request.patch(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`,{data:{name:"Forbidden",reason:"Intento desde Finanzas"}})).status()).toBe(403);
      expect(financeCompanyRead.status()).toBe(200);
      expect((await financeCompanyRead.json()).data).toMatchObject({ id: m01Env.companyAId, canEdit: false });
      const financeCompanyHistory=await pageF.request.get(`${m01Env.baseURL}/api/company/history`);
      expect(financeCompanyHistory.status()).toBe(200);
      expect((await financeCompanyHistory.json()).data.every((row:{fieldName:string})=>row.fieldName.startsWith("company."))).toBe(true);
      expect((await pageF.request.put(`${m01Env.baseURL}/api/company`, { data: { name: "Forbidden Finance" } })).status()).toBe(403);
      expect((await m01Env.readCompanyRow(m01Env.companyAId))?.name).toBe("AF04 Grupo A");
      const financeConfigRead = await pageF.request.get(`${m01Env.baseURL}/api/company/operating-config`);
      const financeConfigWrite = await pageF.request.put(`${m01Env.baseURL}/api/company/operating-config`, {
        data: { managerAuthLimitCents: 999999 },
      });
      console.log("AF-05 FINANZAS config statuses", financeConfigRead.status(), financeConfigWrite.status());
      const beforeImss=await m01Env.readBranchRow(m01Env.branchA1Id),beforeImssLogs=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      const financeImssWrite=await pageF.request.patch(`${m01Env.baseURL}/api/imss/config`,{data:{branchUpdates:[{branchId:m01Env.branchA1Id,imssRegistroPatronal:"F1234567890"}]}});
      const afterImss=await m01Env.readBranchRow(m01Env.branchA1Id),afterImssLogs=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      console.log("AF-05 IMSS functional guard",JSON.stringify({status:financeImssWrite.status(),registrationChanged:afterImss?.imssRegistroPatronal!==beforeImss?.imssRegistroPatronal,logDelta:afterImssLogs-beforeImssLogs}));
      expect(financeImssWrite.status()).toBe(403);expect(afterImss).toEqual(beforeImss);expect(afterImssLogs).toBe(beforeImssLogs);
      const financeImssRead=await pageF.request.get(`${m01Env.baseURL}/api/imss/config`);expect(financeImssRead.status()).toBe(200);
      expect(await financeImssRead.json()).toMatchObject({canConfigure:false,permissions:{canConfigure:false}});
      expect([financeConfigRead.status(), financeConfigWrite.status()]).toEqual([403, 403]);
      expect((await pageF.request.get(`${m01Env.baseURL}/api/company/operating-config/history`)).status()).toBe(403);
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(250000);
      await loginFaltantes(pageE, m01Env.baseURL, m01Env.actors.empA);
      const eBranch=await pageE.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`);
      expect(eBranch.status()).toBe(200);expect(JSON.stringify((await eBranch.json()).data)).not.toMatch(/inviteToken|managerInviteToken/);
      expect((await pageE.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}/history`)).status()).toBe(403);
      expect((await pageE.request.get(`${m01Env.baseURL}/api/company/history`)).status()).toBe(403);
      expect((await pageE.request.get(`${m01Env.baseURL}/api/company/operating-config`)).status()).toBe(403);
      expect((await pageE.request.get(`${m01Env.baseURL}/api/company/operating-config/history`)).status()).toBe(403);
      expect((await pageE.request.put(`${m01Env.baseURL}/api/company/operating-config`, { data: { managerAuthLimitCents: 1 } })).status()).toBe(403);
      expect((await pageE.request.post(`${m01Env.baseURL}/api/branches`, { data: { name: "Emp", code: "EMP" } })).status()).toBe(403);

      // Respeta ventana de rate-limit de Better Auth antes del 4to login
      const pageB = await ctxOwnerB.newPage();
      await pageB.waitForTimeout(10_500);
      await loginFaltantes(pageB, m01Env.baseURL, m01Env.actors.ownerB);
      expect((await (await pageB.request.get(`${m01Env.baseURL}/api/company`)).json()).data.id).toBe(m01Env.companyBId);
      expect((await pageB.request.put(`${m01Env.baseURL}/api/company`, {
        data: { companyId: m01Env.companyAId, name: "Cross", reason:"Intento de cambio entre empresas" },
      })).status()).toBe(400);
      expect((await m01Env.readCompanyRow(m01Env.companyAId))?.name).toBe("AF04 Grupo A");

      // OWNER_B (Empresa B vacía): 0 sucursales propias, bloqueado contra sucursal de Empresa A
      const companyAHistoryCount = await m01Env.countConfigChangeLogs(m01Env.companyAId);
      const ownConfigWrite = await pageB.request.put(`${m01Env.baseURL}/api/company/operating-config?companyId=${m01Env.companyAId}`, {
        data: { companyId: m01Env.companyAId, managerAuthLimitCents: 123456, reason: "Actualizar límite de empresa B" },
      });
      expect(ownConfigWrite.status()).toBe(200);
      expect((await m01Env.readOperatingConfig(m01Env.companyBId))?.managerAuthLimitCents).toBe(123456);
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(250000);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(companyAHistoryCount);
      expect(await m01Env.readConfigChangeLogs(m01Env.companyBId)).toEqual([expect.objectContaining({
        companyId: m01Env.companyBId, userId: m01Env.actors.ownerB.id,
        fieldName: "managerAuthLimitCents", newValue: 123456,
      })]);
      const bBranches = await pageB.request.get(`${m01Env.baseURL}/api/branches`);
      expect(bBranches.status()).toBe(200);
      expect((await bBranches.json()).data).toEqual([]);

      const crossRead = await pageB.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`);
      expect([403, 404]).toContain(crossRead.status());
      const crossPatch = await pageB.request.patch(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`, { data: { name: "Cross",reason:"Intento sobre sucursal ajena" } });
      expect([403, 404]).toContain(crossPatch.status());
      expect((await pageB.request.get(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}/history?companyId=${m01Env.companyAId}`)).status()).toBe(404);
      expect((await m01Env.readBranchRow(m01Env.branchA1Id))?.name).toBe("Sucursal Matriz A");
      const ownHistory = await pageB.request.get(`${m01Env.baseURL}/api/company/operating-config/history?companyId=${m01Env.companyAId}`);
      expect(ownHistory.status()).toBe(200);
      expect((await ownHistory.json()).data).toEqual([expect.objectContaining({ reason: "Actualizar límite de empresa B" })]);
      expect((await pageB.request.put(`${m01Env.baseURL}/api/company?companyId=${m01Env.companyAId}`,{
        data:{name:"Grupo B actualizado",reason:"Actualizar datos propios de B"},
      })).status()).toBe(200);
      expect((await m01Env.readCompanyRow(m01Env.companyBId))?.name).toBe("Grupo B actualizado");
      expect((await m01Env.readCompanyRow(m01Env.companyAId))?.name).toBe("AF04 Grupo A");
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(companyAHistoryCount);
      const foreignCompanyHistory=await pageB.request.get(`${m01Env.baseURL}/api/company/history?companyId=${m01Env.companyAId}`);
      expect(foreignCompanyHistory.status()).toBe(200);
      expect((await foreignCompanyHistory.json()).data).toEqual([expect.objectContaining({fieldName:"company.name",userId:m01Env.actors.ownerB.id,reason:"Actualizar datos propios de B",newValue:"Grupo B actualizado"})]);
    } finally {
      await ctxGerente.close();
      await ctxEmp.close();
      await ctxOwnerB.close();
      await ctxFinance.close();
    }
  });

  test("01.06: motivo desde ambos formularios, histórico NULL, consulta y recuperación", async ({ browser, m01Env }) => {
    await m01Env.seedLegacyHistory();
    const context = await browser.newContext({ baseURL: m01Env.baseURL, viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();
      await loginFaltantes(page, m01Env.baseURL, m01Env.actors.ownerA);
      const response = await page.goto(`${m01Env.baseURL}/dashboard/company/operating-config`);
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "Historial de configuración", exact: true })).toBeVisible();
      await expect(page.getByText("Motivo: Sin motivo registrado", { exact: true })).toBeVisible();
      const history = page.locator("#config-history");
      const ownHistory = await page.request.get(`${m01Env.baseURL}/api/company/operating-config/history`);
      expect(ownHistory.status()).toBe(200);
      const initialRows = (await ownHistory.json()).data;
      expect(initialRows.some((row: { reason: string | null }) => row.reason === null)).toBe(true);
      expect(initialRows.some((row: { reason: string | null }) => row.reason === "Actualizar límite de empresa B")).toBe(false);

      await page.getByLabel("Límite de Autonomía de Gerente", { exact: true }).fill("2600");
      await page.getByRole("button", { name: "Guardar umbrales y parámetros", exact: true }).click();
      await expect(page.getByLabel("Motivo del cambio", { exact: true })).toBeFocused();
      await expect(page.getByText("Explica el motivo con al menos 4 caracteres.", { exact: true })).toBeVisible();
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(250000);
      const reason = "Ajuste operativo <script>window.__auditInjected=1</script>";
      await page.getByLabel("Motivo del cambio", { exact: true }).fill(`  ${reason}  `);
      await page.getByRole("button", { name: "Guardar umbrales y parámetros", exact: true }).click();
      await expect(history.locator("li").filter({ hasText: reason })).toHaveCount(1);
      expect(await page.evaluate(() => Object.prototype.hasOwnProperty.call(window, "__auditInjected"))).toBe(false);
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(260000);
      const saved = (await m01Env.readConfigChangeLogs(m01Env.companyAId)).find(row => row.reason === reason && row.fieldName === "managerAuthLimitCents");
      expect(saved).toMatchObject({ userId: m01Env.actors.ownerA.id, oldValue: 250000, newValue: 260000 });
      await expect(page.getByLabel("Motivo del cambio", { exact: true })).toHaveValue("");

      await page.getByLabel("Tope horas extra dobles", { exact: true }).fill("0");
      await page.getByRole("button", { name: "Guardar política laboral", exact: true }).click();
      await expect(page.getByLabel("Motivo del cambio laboral", { exact: true })).toBeFocused();
      await page.getByLabel("Motivo del cambio laboral", { exact: true }).fill("Prueba de política más restrictiva AF-05");
      await page.getByRole("button", { name: "Guardar política laboral", exact: true }).click();
      await expect(page.getByText("Política laboral guardada.", { exact: true })).toBeVisible();
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.laborOverrides).toEqual({ maxDoubleOvertimeHours: 0 });
      await expect(history.locator("li").filter({ hasText: "Prueba de política más restrictiva AF-05" })).toHaveCount(1);

      await page.route("**/api/company/operating-config/history", route => route.fulfill({ status: 503,
        contentType: "application/json", body: JSON.stringify({ success: false, error: { message: "Fallo sintético de historial" } }) }), { times: 1 });
      await history.getByRole("button", { name: "Actualizar historial", exact: true }).click();
      await expect(history.getByRole("alert")).toContainText("Fallo sintético de historial");
      await history.getByRole("button", { name: "Reintentar historial", exact: true }).click();
      await expect(history.locator("li").filter({ hasText: reason })).toHaveCount(1);
      await page.reload();
      await expect(history.locator("li").filter({ hasText: reason })).toHaveCount(1);
      for (const width of [320, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await history.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(false);
        await page.getByRole("link", { name: "Historial", exact: true }).click();
        if (width === 320 || width === 1440) await page.screenshot({ path: `.tmp/af05-history-${width}.png` });
      }
    } finally { await context.close(); }
  });

  test("AF-05.e3: alta recuperable, datos/horarios/gerente/propiedad y baja auditados desde UI",async({browser,m01Env})=>{
    test.setTimeout(180_000);
    const context=await browser.newContext({baseURL:m01Env.baseURL,viewport:{width:1440,height:900}});
    try{
      const page=await context.newPage();
      page.setDefaultTimeout(20_000);
      await page.route("**/api/whatsapp/session",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({session:null})}));
      await loginFaltantes(page,m01Env.baseURL,m01Env.actors.ownerA);
      expect((await page.goto(`${m01Env.baseURL}/dashboard/company/branches/new`))?.status()).toBe(200);
      await expect(page.getByRole("heading",{name:"Nueva Sucursal",exact:true})).toBeVisible();
      await page.getByLabel("Nombre *",{exact:true}).fill("Sucursal E3 UI");
      await page.getByRole("button",{name:"Crear Sucursal",exact:true}).click();
      const reason=page.getByLabel("Motivo del cambio de sucursal",{exact:true});await expect(reason).toBeFocused();
      let createdId="",creationRequestId="",loseCreationResponse=true;
      await page.route("**/api/branches",async route=>{
        if(route.request().method()!=="POST"||!loseCreationResponse)return route.continue();
        loseCreationResponse=false;
        const response=await route.fetch();expect(response.status()).toBe(201);
        createdId=(await response.json()).data.id;creationRequestId=route.request().postDataJSON().requestId;
        // The database committed; lose only the browser response to exercise a true retry.
        await route.abort("failed");
      });
      await reason.fill("Alta de sucursal desde pantalla E3");await page.getByRole("button",{name:"Crear Sucursal",exact:true}).click();
      await expect(page.getByRole("alert").filter({hasText:"No se pudo guardar la sucursal"}).first()).toBeVisible();
      expect(createdId).toBeTruthy();expect(creationRequestId).toBeTruthy();
      expect((await m01Env.readBranchRow(createdId))?.name).toBe("Sucursal E3 UI");
      await expect(reason).toHaveValue("Alta de sucursal desde pantalla E3");
      await page.getByRole("button",{name:"Crear Sucursal",exact:true}).click();
      await expect(page).toHaveURL(new RegExp(`/dashboard/company/branches/${createdId}$`));
      await expect(page.getByRole("heading",{name:"Sucursal E3 UI",exact:true})).toBeVisible();
      const logs=async()=> (await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(row=>row.fieldName.startsWith(`branch:${createdId}:`));
      expect(await logs()).toHaveLength(1);expect((await logs())[0]).toMatchObject({userId:m01Env.actors.ownerA.id,fieldName:`branch:${createdId}:CREATE`,oldValue:null,newValue:{name:"Sucursal E3 UI"}});
      await page.getByLabel("Nombre",{exact:true}).fill("Sucursal E3 Renombrada");await reason.fill("Renombrar sucursal con rollback");
      const before=await m01Env.readBranchRow(createdId);
      await m01Env.setAuditFailure(true);
      try{
        const [failed]=await Promise.all([page.waitForResponse(response=>response.url().endsWith(`/api/branches/${createdId}`)&&response.request().method()==="PATCH"),page.getByRole("button",{name:"Guardar Cambios",exact:true}).click()]);
        expect(failed.status()).toBe(500);expect(await m01Env.readBranchRow(createdId)).toEqual(before);expect(await logs()).toHaveLength(1);
        await expect(reason).toHaveValue("Renombrar sucursal con rollback");
      }finally{await m01Env.setAuditFailure(false);}
      await page.getByRole("button",{name:"Guardar Cambios",exact:true}).click();await expect(page.getByRole("heading",{name:"Sucursal E3 Renombrada",exact:true})).toBeVisible();
      await expect(reason).toHaveValue("");expect(await logs()).toHaveLength(2);
      await page.getByRole("tab",{name:"Horarios",exact:true}).click();await page.locator('input[type="time"]').first().fill("08:30");
      await reason.fill("Actualizar apertura de lunes E3");await page.getByRole("button",{name:"Guardar Horarios",exact:true}).click();await expect(reason).toHaveValue("");
      expect((await m01Env.readBranchRow(createdId))?.operatingHours).toMatchObject({monday:{open:"08:30"}});
      await page.getByRole("tab",{name:"Información General",exact:true}).click();
      const manager=page.locator('[data-slot="card"]').filter({hasText:"Gerente de Sucursal"});
      await manager.getByRole("combobox").click();await page.getByRole("option",{name:/CF08 GERENTE/}).click();await expect(reason).toBeFocused();
      expect((await m01Env.readBranchRow(createdId))?.managerId).toBeNull();
      await reason.fill("Asignar gerente propio E3");await manager.getByRole("combobox").click();await page.getByRole("option",{name:/CF08 GERENTE/}).click();
      await expect(reason).toHaveValue("");expect((await m01Env.readBranchRow(createdId))?.managerId).toBe(m01Env.actors.gerenteA.id);
      await page.getByLabel("Propiedad de la sucursal",{exact:true}).click();await page.getByRole("option",{name:"Sucursal franchizada",exact:true}).click();
      await page.locator("#franchiseeUserId").click();await page.getByRole("option",{name:/CF08 GERENTE/}).click();
      await reason.fill("Capturar responsabilidad de franquicia E3");await page.getByRole("button",{name:"Guardar Cambios",exact:true}).click();await expect(reason).toHaveValue("");
      expect(await m01Env.readBranchRow(createdId)).toMatchObject({ownershipType:"FRANCHISE",franchiseeUserId:m01Env.actors.gerenteA.id});
      const concurrentReason="Prueba de cambios paralelos de sucursal";
      const responses=await Promise.all([{name:"Sucursal E3 Concurrente"},{ownershipType:"OWNED"}].map(data=>page.request.patch(`${m01Env.baseURL}/api/branches/${createdId}`,{data:{...data,reason:concurrentReason}})));
      expect(responses.map(response=>response.status())).toEqual([200,200]);
      const parallel=(await logs()).filter(row=>row.reason===concurrentReason);expect(parallel).toHaveLength(2);
      const first=parallel.find(row=>(row.oldValue as {name:string;ownershipType:string}).name==="Sucursal E3 Renombrada"&&(row.oldValue as {ownershipType:string}).ownershipType==="FRANCHISE")!;
      const second=parallel.find(row=>row!==first)!;expect(second.oldValue).toEqual(first.newValue);expect(second.performedAt.getTime()).toBeGreaterThanOrEqual(first.performedAt.getTime());
      expect(await m01Env.readBranchRow(createdId)).toMatchObject({name:"Sucursal E3 Concurrente",ownershipType:"OWNED",franchiseeUserId:null});
      console.log("AF-05 branch concurrent chain",JSON.stringify({count:parallel.length,consistent:true}));
      await page.getByRole("button",{name:"Desactivar sucursal",exact:true}).click();await expect(reason).toBeFocused();
      await reason.fill("Baja lógica confirmada de sucursal E3");await page.getByRole("button",{name:"Desactivar sucursal",exact:true}).click();
      const dialog=page.getByRole("dialog");await expect(dialog.getByRole("heading",{name:"Desactivar sucursal",exact:true})).toBeVisible();
      const countBeforeDelete=(await logs()).length;await m01Env.setAuditFailure(true);
      try{
        const [failed]=await Promise.all([page.waitForResponse(response=>response.url().endsWith(`/api/branches/${createdId}`)&&response.request().method()==="DELETE"),dialog.getByRole("button",{name:"Confirmar desactivación",exact:true}).click()]);
        expect(failed.status()).toBe(500);expect((await m01Env.readBranchRow(createdId))?.active).toBe(true);expect(await logs()).toHaveLength(countBeforeDelete);
      }finally{await m01Env.setAuditFailure(false);}
      await dialog.getByRole("button",{name:"Confirmar desactivación",exact:true}).click();await expect(dialog).not.toBeVisible();
      expect((await m01Env.readBranchRow(createdId))?.active).toBe(false);await expect(reason).toHaveValue("");
      const finalLogs=await logs();expect(finalLogs).toHaveLength(countBeforeDelete+1);expect(finalLogs.filter(row=>row.fieldName.endsWith(":DEACTIVATE"))).toHaveLength(1);
      expect((await page.request.delete(`${m01Env.baseURL}/api/branches/${createdId}`,{data:{reason:"Repetir baja sin duplicar evento"}})).status()).toBe(200);expect(await logs()).toHaveLength(finalLogs.length);
      const history=page.locator("#branch-history");await expect(history.locator("li")).toHaveCount(finalLogs.length);
      const privateBranch=(await(await page.request.get(`${m01Env.baseURL}/api/branches/${createdId}`)).json()).data;
      const historyResponse=await page.request.get(`${m01Env.baseURL}/api/branches/${createdId}/history`);expect(historyResponse.status()).toBe(200);
      const historyText=JSON.stringify((await historyResponse.json()).data);expect([privateBranch.inviteToken,privateBranch.managerInviteToken].some(token=>historyText.includes(token))).toBe(false);expect(historyText).not.toContain("example.invalid");
      await page.route("**/api/branches/*/history",route=>route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({success:false,error:{message:"Fallo sintético de historial de sucursal"}})}),{times:1});
      await history.getByRole("button",{name:"Actualizar historial de sucursal",exact:true}).click();await expect(history.getByRole("alert")).toContainText("Fallo sintético de historial de sucursal");
      await history.getByRole("button",{name:"Reintentar historial de sucursal",exact:true}).click();await expect(history.locator("li")).toHaveCount(finalLogs.length);
      await page.reload();await expect(history.locator("li")).toHaveCount(finalLogs.length);
      for(const width of [320,768,1024,1440]){
        await page.setViewportSize({width,height:900});expect(await history.evaluate(element=>element.scrollWidth>element.clientWidth)).toBe(false);
        expect(await page.locator("form").evaluate(element=>element.scrollWidth>element.clientWidth)).toBe(false);
        expect(await page.locator("main").evaluate(element=>element.scrollWidth>element.clientWidth)).toBe(false);
        await history.scrollIntoViewIfNeeded();if(width===320||width===1440)await page.screenshot({path:`.tmp/af05-branch-history-${width}.png`});
      }
    }finally{await context.close().catch(()=>{});}
  });

  test("AF-05.e4b1: captura IMSS revierte ante fallo de historial y serializa ambos canales de edición", async ({browser,m01Env}) => {
    const context=await browser.newContext({baseURL:m01Env.baseURL});
    try {
      const page=await context.newPage();await loginFaltantes(page,m01Env.baseURL,m01Env.actors.ownerA);
      const creation=await page.request.post(`${m01Env.baseURL}/api/branches`,{data:{name:"Sucursal IMSS B1",reason:"Preparar segunda sucursal para captura IMSS",requestId:randomUUID()}});
      expect(creation.status()).toBe(201);const otherId=(await creation.json()).data.id;
      const initial=await m01Env.readBranchRow(m01Env.branchA1Id),other=await m01Env.readBranchRow(otherId);
      const initialCount=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      const input={branchUpdates:[{branchId:m01Env.branchA1Id,imssRegistroPatronal:"A1234567890"},{branchId:otherId,imssRegistroPatronal:"B1234567890"}]};
      const imssReason="Capturar registros patronales desde configuración IMSS";
      const patch=(data:Record<string,unknown>)=>page.request.patch(`${m01Env.baseURL}/api/imss/config`,{data:{reason:imssReason,...data}});
      await m01Env.setAuditFailure(true);
      try {
        expect((await patch(input)).status()).toBe(500);
        expect(await m01Env.readBranchRow(m01Env.branchA1Id)).toEqual(initial);expect(await m01Env.readBranchRow(otherId)).toEqual(other);
        expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(initialCount);
      } finally {await m01Env.setAuditFailure(false);}
      expect((await patch(input)).status()).toBe(200);
      expect((await m01Env.readBranchRow(m01Env.branchA1Id))?.imssRegistroPatronal).toBe("A1234567890");
      expect((await m01Env.readBranchRow(otherId))?.imssRegistroPatronal).toBe("B1234567890");
      const legacy=async()=> (await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(row=>row.fieldName==="branches.imssRegistroPatronal"&&(row.newValue as {branchId:string}).branchId===m01Env.branchA1Id);
      expect(await legacy()).toEqual([expect.objectContaining({userId:m01Env.actors.ownerA.id,oldValue:{branchId:m01Env.branchA1Id,branchName:initial!.name,registroPatronal:initial!.imssRegistroPatronal},newValue:{branchId:m01Env.branchA1Id,branchName:initial!.name,registroPatronal:"A1234567890"},reason:imssReason})]);
      const count=await m01Env.countConfigChangeLogs(m01Env.companyAId);expect((await patch(input)).status()).toBe(200);expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(count);
      const beforeRace=new Set((await m01Env.readConfigChangeLogs(m01Env.companyAId)).map(row=>JSON.stringify(row)));
      const responses=await Promise.all([
        patch({branchUpdates:[{branchId:m01Env.branchA1Id,imssRegistroPatronal:"C1234567890"}]}),
        page.request.patch(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`,{data:{imssRegistroPatronal:"D1234567890",reason:"Captura paralela desde administración de sucursal"}}),
      ]);
      expect(responses.map(response=>response.status())).toEqual([200,200]);
      const changes=(await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(row=>!beforeRace.has(JSON.stringify(row)));
      expect(changes).toHaveLength(2);expect(changes.map(row=>row.fieldName).sort()).toEqual([`branch:${m01Env.branchA1Id}:UPDATE`,"branches.imssRegistroPatronal"].sort());
      const normalize=(row:typeof changes[number])=>({before:row.fieldName.startsWith("branch:")?(row.oldValue as {imssRegistroPatronal:string}).imssRegistroPatronal:(row.oldValue as {registroPatronal:string}).registroPatronal,after:row.fieldName.startsWith("branch:")?(row.newValue as {imssRegistroPatronal:string}).imssRegistroPatronal:(row.newValue as {registroPatronal:string}).registroPatronal});
      const chain=changes.map(normalize),first=chain.find(row=>row.before==="A1234567890")!,second=chain.find(row=>row!==first)!;
      expect(first).toBeDefined();expect(second.before).toBe(first.after);expect((await m01Env.readBranchRow(m01Env.branchA1Id))?.imssRegistroPatronal).toBe(second.after);
      console.log("AF-05 IMSS cross-channel atomicity",JSON.stringify({rollback:true,retry:true,noOp:true,events:changes.length,consistent:true}));
    } finally {await context.close();}
  });
  test("AF-05.e4b2c: motivo IMSS obligatorio, body estricto y recuperación del formulario", async ({browser,m01Env}) => {
    const context=await browser.newContext({baseURL:m01Env.baseURL,viewport:{width:1280,height:900}});
    try {
      const page=await context.newPage();await loginFaltantes(page,m01Env.baseURL,m01Env.actors.ownerA);
      const initial=await m01Env.readBranchRow(m01Env.branchA1Id),count=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      const registration=initial?.imssRegistroPatronal==="E1234567890"?"F1234567890":"E1234567890";
      const branchUpdates=[{branchId:m01Env.branchA1Id,imssRegistroPatronal:registration}];
      const invalid=[{branchUpdates},...[null,"   ","abc",123,"x".repeat(1001)].map(reason=>({branchUpdates,reason})),
        {branchUpdates,reason:"Motivo válido",companyId:m01Env.companyBId},{branchUpdates,reason:"Motivo válido",actorId:"forged"},
        {branchUpdates:[{...branchUpdates[0],reason:"Motivo anidado"}],reason:"Motivo válido"}];
      for(const data of invalid){expect((await page.request.patch(`${m01Env.baseURL}/api/imss/config`,{data})).status()).toBe(400);}
      expect((await page.request.patch(`${m01Env.baseURL}/api/imss/config`,{data:"{",headers:{"content-type":"application/json"}})).status()).toBe(400);
      expect(await m01Env.readBranchRow(m01Env.branchA1Id)).toEqual(initial);expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(count);

      await page.goto(`${m01Env.baseURL}/dashboard/compliance/imss/configuracion`);
      const form=page.locator("form").filter({has:page.locator(`#imss-registro-${m01Env.branchA1Id}`)});
      const value=form.locator(`#imss-registro-${m01Env.branchA1Id}`),reason=form.getByLabel("Motivo del cambio",{exact:true}),save=form.getByRole("button",{name:"Guardar",exact:true});
      await value.fill(registration);await expect(save).toBeDisabled();
      await reason.fill("abc");await expect(save).toBeDisabled();
      const explanation="Corrección del registro según tarjeta patronal de la sucursal";
      await reason.fill(`  ${explanation}  `);await expect(save).toBeEnabled();
      await m01Env.setAuditFailure(true);
      try {
        const [failed]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/imss/config")&&r.request().method()==="PATCH"),save.click()]);
        expect(failed.status()).toBe(500);await expect(form.getByRole("alert")).toContainText("No se pudo completar");
        await expect(value).toHaveValue(registration);await expect(reason).toHaveValue(`  ${explanation}  `);await expect(save).toBeEnabled();
        expect(await m01Env.readBranchRow(m01Env.branchA1Id)).toEqual(initial);expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(count);
      } finally {await m01Env.setAuditFailure(false);}
      await reason.focus();await page.keyboard.press("Tab");await expect(save).toBeFocused();
      const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/imss/config")&&r.request().method()==="PATCH"),page.keyboard.press("Enter")]);
      expect(saved.status()).toBe(200);await expect(reason).toHaveValue("");await expect(save).toBeDisabled();
      expect((await m01Env.readBranchRow(m01Env.branchA1Id))?.imssRegistroPatronal).toBe(registration);
      const changes=(await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(row=>row.fieldName==="branches.imssRegistroPatronal"&&(row.newValue as {branchId:string}).branchId===m01Env.branchA1Id&&row.reason===explanation);
      expect(changes).toEqual([expect.objectContaining({userId:m01Env.actors.ownerA.id,reason:explanation,oldValue:{branchId:m01Env.branchA1Id,branchName:initial!.name,registroPatronal:initial!.imssRegistroPatronal},newValue:{branchId:m01Env.branchA1Id,branchName:initial!.name,registroPatronal:registration}})]);
      const afterCount=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      expect((await page.request.patch(`${m01Env.baseURL}/api/imss/config`,{data:{branchUpdates,reason:explanation}})).status()).toBe(200);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(afterCount);
      for(const width of [320,768,1024,1440]){
        await page.setViewportSize({width,height:900});await expect(reason).toBeVisible();
        expect(await form.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(false);
        expect(await page.locator("main").evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(false);
        if(width===320||width===1440)await form.screenshot({path:`.tmp/af05-imss-reason-${width}.png`});
      }
      console.log("AF-05 IMSS reason",JSON.stringify({invalidBodies:invalid.length+1,unchangedOnReject:true,rollback:true,retainedInput:true,retry:true,reasonStored:true,noOp:true}));
    }finally{await context.close();}
  });
  test("AF-05.e4b2d: historial IMSS con origen, permisos y recuperación",async({browser,m01Env})=>{
    const context=await browser.newContext({baseURL:m01Env.baseURL,viewport:{width:1280,height:900}});
    const finance=await browser.newContext({baseURL:m01Env.baseURL}),foreign=await browser.newContext({baseURL:m01Env.baseURL}),manager=await browser.newContext({baseURL:m01Env.baseURL});
    try{
      const page=await context.newPage();
      // This case verifies history, using the real auth endpoint and its context cookies.
      const signIn=async(target:typeof page,actor:{email:string;password:string})=>{
        const response=await target.request.post(`${m01Env.baseURL}/api/auth/sign-in/email`,{data:{email:actor.email,password:actor.password},headers:{Origin:m01Env.baseURL}});
        expect(response.status()).toBe(200);
      };
      await signIn(page,m01Env.actors.ownerA);
      const url=`${m01Env.baseURL}/api/imss/config/history?branchId=${m01Env.branchA1Id}`;
      const initial=await page.request.get(url);expect(initial.status()).toBe(200);
      expect((await page.request.patch(`${m01Env.baseURL}/api/imss/config`,{data:{reason:"Preparar captura desde IMSS para consulta",branchUpdates:[{branchId:m01Env.branchA1Id,imssRegistroPatronal:"G1234567890"}]}})).status()).toBe(200);
      expect((await page.request.patch(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`,{data:{reason:"Preparar captura desde Sucursales para consulta",imssRegistroPatronal:"H1234567890"}})).status()).toBe(200);
      const emptyId=await m01Env.seedLegacyImssHistory();
      const rows=await(await page.request.get(url)).json();expect(rows.entries.some((row:{source:string})=>row.source==="IMSS")).toBe(true);
      expect(rows.entries.some((row:{source:string})=>row.source==="BRANCHES")).toBe(true);
      expect(rows.entries.some((row:{reason:string|null;before:{recorded:boolean}})=>row.reason===null&&!row.before.recorded)).toBe(true);
      expect(JSON.stringify(rows)).not.toMatch(/HIDDEN_HISTORY_TOKEN|inviteToken|managerInviteToken|email|operatingHours/);
      const pageF=await finance.newPage();await signIn(pageF,m01Env.actors.finanzasA);
      expect((await pageF.request.get(url)).status()).toBe(403);
      const pageB=await foreign.newPage();await signIn(pageB,m01Env.actors.ownerB);
      expect((await pageB.request.get(url+`&companyId=${m01Env.companyAId}`)).status()).toBe(404);
      const financePage=await pageF.goto(`${m01Env.baseURL}/dashboard/compliance/imss/configuracion`);expect(financePage?.status()).toBe(403);
      await expect(pageF.getByText("403 · Acceso denegado",{exact:true})).toBeVisible();await expect(pageF.locator("#imss-config-history")).toHaveCount(0);
      let fail=true;
      await page.route("**/api/imss/config/history?**",async route=>{if(fail){fail=false;await route.fulfill({status:500,contentType:"application/json",body:JSON.stringify({error:"No se pudo cargar el historial IMSS"})});}else await route.continue();});
      await page.goto(`${m01Env.baseURL}/dashboard/compliance/imss/configuracion`);const history=page.locator("#imss-config-history");
      await expect(history.getByRole("alert")).toBeVisible();await history.getByRole("button",{name:"Reintentar historial",exact:true}).click();
      await history.getByLabel("Sucursal del historial",{exact:true}).selectOption(m01Env.branchA1Id);
      await expect(history.locator("li")).toHaveCount(rows.entries.length);
      await expect(history).toContainText("Configuración IMSS");await expect(history).toContainText("Administración de sucursales");
      await expect(history).toContainText("Sin motivo registrado");await expect(history).toContainText("Dato no disponible en el historial");
      await expect(history).toContainText(m01Env.actors.ownerA.id);
      await history.getByLabel("Sucursal del historial",{exact:true}).selectOption(emptyId);await expect(history).toContainText("No hay cambios del registro patronal");
      await history.getByLabel("Sucursal del historial",{exact:true}).selectOption(m01Env.branchA1Id);await expect(history.locator("li")).toHaveCount(rows.entries.length);
      const form=page.locator("form").filter({has:page.locator(`#imss-registro-${m01Env.branchA1Id}`)});
      await history.getByLabel("Sucursal del historial",{exact:true}).selectOption(emptyId);await expect(history).toContainText("No hay cambios del registro patronal");
      await form.locator(`#imss-registro-${m01Env.branchA1Id}`).fill("J1234567890");
      const uiReason="Verificar actualización del historial tras guardar esta sucursal";
      await form.getByLabel("Motivo del cambio",{exact:true}).fill(uiReason);
      const [saved]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/imss/config")&&r.request().method()==="PATCH"),form.getByRole("button",{name:"Guardar",exact:true}).click()]);
      expect(saved.status()).toBe(200);await expect(history).toContainText(uiReason);
      await expect(history.getByLabel("Sucursal del historial",{exact:true})).toHaveValue(m01Env.branchA1Id);
      await expect(history.locator("li")).toHaveCount(rows.entries.length+1);
      const pageG=await manager.newPage();await pageG.waitForTimeout(10_500);await signIn(pageG,m01Env.actors.gerenteA);expect((await pageG.request.get(url)).status()).toBe(403);
      await pageG.goto(`${m01Env.baseURL}/dashboard/compliance/imss/configuracion`);await expect(pageG.getByText("Esta pantalla es de consulta",{exact:false})).toBeVisible();await expect(pageG.locator("#imss-config-history")).toHaveCount(0);
      for(const width of [320,768,1024,1440]){
        await page.setViewportSize({width,height:900});expect(await history.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(false);
        expect(await page.locator("main").evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(false);
        if(width===320||width===1440)await history.screenshot({path:`.tmp/af05-imss-history-${width}.png`});
      }
      console.log("AF-05 IMSS history",JSON.stringify({sources:2,legacyUnknown:true,finance:403,foreign:404,recovery:true,projectionSafe:true,refreshAfterSave:true}));
    }finally{await context.close();await finance.close();await foreign.close();await manager.close();}
  });
  test("AF-05.e4b2c2: UUID IMSS canónico, duplicados y alcance sin pérdida de registro",async({browser,m01Env})=>{
    const context=await browser.newContext({baseURL:m01Env.baseURL});
    try{
      const page=await context.newPage();
      expect((await page.request.post(`${m01Env.baseURL}/api/auth/sign-in/email`,{data:{email:m01Env.actors.ownerA.email,password:m01Env.actors.ownerA.password},headers:{Origin:m01Env.baseURL}})).status()).toBe(200);
      const url=`${m01Env.baseURL}/api/imss/config`,id=m01Env.branchA1Id,upper=id.toUpperCase(),reason="Captura patronal con identificador canónico";
      const patch=(data:Record<string,unknown>,suffix="")=>page.request.patch(url+suffix,{data:{reason,...data}});
      expect((await patch({branchUpdates:[{branchId:id,imssRegistroPatronal:"L1234567890"}]})).status()).toBe(200);
      const beforeCount=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      expect((await patch({branchUpdates:[{branchId:upper,imssRegistroPatronal:"M1234567890"}]})).status()).toBe(200);
      const stored=await m01Env.readBranchRow(id);
      console.log("AF-05 IMSS uppercase target",JSON.stringify({stored:stored?.imssRegistroPatronal,expected:"M1234567890"}));
      expect(stored?.imssRegistroPatronal).toBe("M1234567890");
      const audit=(await m01Env.readConfigChangeLogs(m01Env.companyAId)).filter(row=>row.reason===reason&&row.newValue!==null&&typeof row.newValue==="object"&&"registroPatronal" in row.newValue&&row.newValue.registroPatronal==="M1234567890");
      expect(audit).toEqual([expect.objectContaining({userId:m01Env.actors.ownerA.id,fieldName:"branches.imssRegistroPatronal",
        oldValue:expect.objectContaining({branchId:id,registroPatronal:"L1234567890"}),
        newValue:expect.objectContaining({branchId:id,registroPatronal:"M1234567890"})})]);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(beforeCount+1);
      expect((await patch({branchUpdates:[{branchId:upper,imssRegistroPatronal:"M1234567890"}]})).status()).toBe(200);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(beforeCount+1);
      const duplicate={branchUpdates:[{branchId:id,imssRegistroPatronal:"N1234567890"},{branchId:upper,imssRegistroPatronal:"P1234567890"}]};
      expect((await patch(duplicate)).status()).toBe(200);expect((await m01Env.readBranchRow(id))?.imssRegistroPatronal).toBe("P1234567890");
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(beforeCount+2);
      expect((await patch({imssRegistroPatronal:"Q1234567890"},`?branchId=${upper}`)).status()).toBe(200);
      expect((await m01Env.readBranchRow(id))?.imssRegistroPatronal).toBe("Q1234567890");
      const creation=await page.request.post(`${m01Env.baseURL}/api/branches`,{data:{name:"UUID fuera del alcance",reason:"Preparar prueba de alcance UUID",requestId:randomUUID()}});
      expect(creation.status()).toBe(201);const secondId=(await creation.json()).data.id;
      const count=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      expect((await patch({branchUpdates:[{branchId:secondId.toUpperCase(),imssRegistroPatronal:"R1234567890"}]},`?branchId=${upper}`)).status()).toBe(403);
      expect((await m01Env.readBranchRow(secondId))?.imssRegistroPatronal).toBeNull();expect((await m01Env.readBranchRow(id))?.imssRegistroPatronal).toBe("Q1234567890");
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(count);
      console.log("AF-05 IMSS UUID",JSON.stringify({uppercase:true,canonicalAudit:true,mixedCaseLastWins:true,noOp:true,scopedShorthand:true,outsideScope:403}));
    }finally{await context.close();}
  });
  test("AF-05.e4c1: identidad web de join y estado de verificación de correo",async({browser,m01Env})=>{
    const anonCtx=await browser.newContext({baseURL:m01Env.baseURL,viewport:{width:1280,height:900}});
    const otherCtx=await browser.newContext({baseURL:m01Env.baseURL,viewport:{width:1280,height:900}});
    const inviteeCtx=await browser.newContext({baseURL:m01Env.baseURL,viewport:{width:1280,height:900}});
    try{
      const anonPage=await anonCtx.newPage();
      const victimBefore=await m01Env.readUserRow(m01Env.actors.ownerB.email);
      expect(victimBefore).not.toBeNull();
      // 1. Anonymous POST targeting existing account -> 401, DB unchanged
      const anonRes=await anonPage.request.post(`${m01Env.baseURL}/api/join`,{data:{name:"Intruder",email:m01Env.actors.ownerB.email,password:"Synthetic-123456!",inviteToken:m01Env.branchA1InviteToken}});
      expect(anonRes.status()).toBe(401);
      expect(await m01Env.readUserRow(m01Env.actors.ownerB.email)).toEqual(victimBefore);
      // 2. Malformed token does not echo invitation material
      const badTokenRes=await anonPage.request.post(`${m01Env.baseURL}/api/join`,{data:{name:"Test",email:"bad@example.invalid",password:"Synthetic-123456!",inviteToken:"SECRET-RAW-INVITE-MATERIAL"}});
      expect(badTokenRes.status()).toBe(400);
      expect(await badTokenRes.text()).not.toContain("SECRET-RAW-INVITE-MATERIAL");
      // 3. Different authenticated principal targeting another account -> 403, DB unchanged
      const otherPage=await otherCtx.newPage();
      expect((await otherPage.request.post(`${m01Env.baseURL}/api/auth/sign-in/email`,{data:{email:m01Env.actors.empA.email,password:m01Env.actors.empA.password},headers:{Origin:m01Env.baseURL}})).status()).toBe(200);
      const foreignRes=await otherPage.request.post(`${m01Env.baseURL}/api/join`,{data:{name:"Intruder",email:m01Env.actors.ownerB.email,inviteToken:m01Env.branchA1InviteToken}});
      expect(foreignRes.status()).toBe(403);
      expect(await m01Env.readUserRow(m01Env.actors.ownerB.email)).toEqual(victimBefore);
      // 4. UI anonymous attempt on existing email shows alert and keeps account untouched
      const joinUrl=`${m01Env.baseURL}/join/${m01Env.branchA1InviteToken}`;
      await anonPage.goto(joinUrl);
      await expect(anonPage.getByLabel("Correo Electrónico")).toBeVisible();
      await anonPage.getByLabel("Nombre Completo").fill("Intento Anónimo");
      await anonPage.getByLabel("Correo Electrónico").fill(m01Env.actors.ownerB.email);
      await anonPage.getByLabel("Contraseña").fill("Synthetic-123456!");
      const [uiReject]=await Promise.all([
        anonPage.waitForResponse(r=>r.url().endsWith("/api/join")&&r.request().method()==="POST"),
        anonPage.getByRole("button",{name:"Registrarse y Unirse"}).click(),
      ]);
      expect(uiReject.status()).toBe(401);
      await expect(anonPage.locator("main").getByRole("alert")).toContainText("iniciar sesión");
      expect(await m01Env.readUserRow(m01Env.actors.ownerB.email)).toEqual(victimBefore);
      // 5. UI new account registration keeps emailVerified=false
      const newEmail=`cf08-join-new-${randomUUID()}@example.invalid`;
      await anonPage.getByLabel("Nombre Completo").fill("Nuevo Integrante");
      await anonPage.getByLabel("Correo Electrónico").fill(newEmail);
      await anonPage.getByLabel("Contraseña").fill("Synthetic-Join-2026!");
      const [uiSignup]=await Promise.all([
        anonPage.waitForResponse(r=>r.url().endsWith("/api/join")&&r.request().method()==="POST"),
        anonPage.getByRole("button",{name:"Registrarse y Unirse"}).click(),
      ]);
      expect(uiSignup.status()).toBe(200);
      expect(await m01Env.readUserRow(newEmail)).toMatchObject({
        companyId:m01Env.companyAId,branchId:m01Env.branchA1Id,role:"EMPLEADO",emailVerified:false,
      });
      // 6. UI authenticated existing unverified account accepts without verifying email
      const unverified=await m01Env.seedUnverifiedUser();
      const inviteePage=await inviteeCtx.newPage();
      expect((await inviteePage.request.post(`${m01Env.baseURL}/api/auth/sign-in/email`,{data:{email:unverified.email,password:unverified.password},headers:{Origin:m01Env.baseURL}})).status()).toBe(200);
      await inviteePage.goto(joinUrl);
      await expect(inviteePage.getByText(unverified.email)).toBeVisible();
      await expect(inviteePage.getByLabel("Contraseña")).toHaveCount(0);
      for(const width of [320,768,1024,1440]){
        await inviteePage.setViewportSize({width,height:900});
        expect(await inviteePage.locator("main").evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(false);
      }
      const [uiAccept]=await Promise.all([
        inviteePage.waitForResponse(r=>r.url().endsWith("/api/join")&&r.request().method()==="POST"),
        inviteePage.getByRole("button",{name:"Aceptar invitación"}).click(),
      ]);
      expect(uiAccept.status()).toBe(200);
      expect(await m01Env.readUserRow(unverified.email)).toMatchObject({
        id:unverified.id,companyId:m01Env.companyAId,branchId:m01Env.branchA1Id,role:"EMPLEADO",emailVerified:false,
      });
      console.log("AF-05 join identity",JSON.stringify({anon401:true,foreign403:true,noTokenEcho:true,newSignupUnverified:true,authAcceptUnverified:true}));
    }finally{await anonCtx.close();await otherCtx.close();await inviteeCtx.close();}
  });
  test("AF-05.e4c2: aceptación web transaccional, capacidad/membresía/roles, idempotencia y auditoría",async({browser,m01Env})=>{
    const ownerCtx=await browser.newContext({baseURL:m01Env.baseURL});
    const foreignCtx=await browser.newContext({baseURL:m01Env.baseURL});
    const mgrCtx=await browser.newContext({baseURL:m01Env.baseURL});
    const inviteeCtx=await browser.newContext({baseURL:m01Env.baseURL});
    try{
      const scenario=await m01Env.seedJoinScenario();
      const unverified=await m01Env.seedUnverifiedUser();
      const signIn=async(ctx:typeof ownerCtx,actor:{email:string;password:string})=>{
        const page=await ctx.newPage();
        for(let attempt=0;attempt<3;attempt++){
          const res=await page.request.post(`${m01Env.baseURL}/api/auth/sign-in/email`,{data:{email:actor.email,password:actor.password},headers:{Origin:m01Env.baseURL}});
          if(res.status()===200)return page;
          expect(res.status()).toBe(429);
          await page.waitForTimeout(10_500);
        }
        throw new Error(`sign-in rate-limited for ${actor.email}`);
      };
      const ownerPage=await signIn(ownerCtx,m01Env.actors.ownerA);
      const foreignPage=await signIn(foreignCtx,m01Env.actors.ownerB);
      const mgrPage=await signIn(mgrCtx,m01Env.actors.gerenteA);
      const inviteePage=await signIn(inviteeCtx,unverified);
      const logsBefore=await m01Env.countConfigChangeLogs(m01Env.companyAId);
      // 1. Inactive branch invite -> 400
      expect((await inviteePage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:unverified.email,inviteToken:scenario.inactiveToken}})).status()).toBe(400);
      // 2. Cross-company transfer -> 409
      expect((await foreignPage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:m01Env.actors.ownerB.email,inviteToken:scenario.activeEmpToken}})).status()).toBe(409);
      // 3. Privileged role OWNER in same company -> 409
      expect((await ownerPage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:m01Env.actors.ownerA.email,inviteToken:scenario.activeMgrToken}})).status()).toBe(409);
      // 4. GERENTE demotion via employee invite -> 409
      expect((await mgrPage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:m01Env.actors.gerenteA.email,inviteToken:scenario.activeEmpToken}})).status()).toBe(409);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(logsBefore);
      // 5. Audit failure rolls back both user and branch.managerId
      const userBefore=await m01Env.readUserRow(unverified.email);
      const branchBefore=await m01Env.readBranchRow(scenario.activeBranchId);
      await m01Env.setAuditFailure(true);
      try{
        expect((await inviteePage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:unverified.email,inviteToken:scenario.activeMgrToken}})).status()).toBe(500);
        expect(await m01Env.readUserRow(unverified.email)).toEqual(userBefore);
        expect(await m01Env.readBranchRow(scenario.activeBranchId)).toEqual(branchBefore);
        expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(logsBefore);
      }finally{await m01Env.setAuditFailure(false);}
      // 6. Retry succeeds atomically with 2 audit logs, zero token leakage, and ignores forged web phone
      const okRes=await inviteePage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:unverified.email,inviteToken:scenario.activeMgrToken,phone:"5215599998888"}});
      expect(okRes.status()).toBe(200);
      expect((await okRes.json()).data).toMatchObject({userId:unverified.id,existing:true,role:"GERENTE",replayed:false});
      expect(await m01Env.readUserRow(unverified.email)).toMatchObject({companyId:m01Env.companyAId,branchId:scenario.activeBranchId,role:"GERENTE",emailVerified:false,whatsappPhone:null});
      // 6b. WhatsApp webhook provenance rejects unauthenticated/wrong-token POST without external messages
      expect((await inviteePage.request.post(`${m01Env.baseURL}/api/whatsapp/webhook`,{data:{}})).status()).toBe(405);
      expect((await inviteePage.request.post(`${m01Env.baseURL}/api/whatsapp/webhook/forged-token-2026`,{data:{}})).status()).toBe(404);
      expect((await m01Env.readBranchRow(scenario.activeBranchId))?.managerId).toBe(unverified.id);
      const allLogs=await m01Env.readConfigChangeLogs(m01Env.companyAId);
      expect(allLogs.length).toBe(logsBefore+2);
      const joinLogs=allLogs.filter(l=>l.userId===unverified.id);
      expect(joinLogs).toHaveLength(2);
      expect(JSON.stringify(joinLogs)).not.toContain(scenario.activeMgrToken);
      expect(joinLogs.some(l=>l.fieldName===`branch:${scenario.activeBranchId}:UPDATE`)).toBe(true);
      expect(joinLogs.some(l=>l.fieldName==="user.branch_assignment")).toBe(true);
      // 7. Concurrent idempotent replay -> 200 replayed:true, 0 extra logs
      const [rep1,rep2]=await Promise.all([
        inviteePage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:unverified.email,inviteToken:scenario.activeMgrToken}}),
        inviteePage.request.post(`${m01Env.baseURL}/api/join`,{data:{email:unverified.email,inviteToken:scenario.activeMgrToken}}),
      ]);
      expect(rep1.status()).toBe(200);expect(rep2.status()).toBe(200);
      expect((await rep1.json()).data.replayed).toBe(true);expect((await rep2.json()).data.replayed).toBe(true);
      expect(await m01Env.countConfigChangeLogs(m01Env.companyAId)).toBe(logsBefore+2);
      console.log("AF-05 join acceptance",JSON.stringify({inactive400:true,crossCompany409:true,privileged409:true,demote409:true,rollback:true,retry:true,auditCount:2,noTokenLeak:true,idempotentReplay:true}));
    }finally{await ownerCtx.close();await foreignCtx.close();await mgrCtx.close();await inviteeCtx.close();}
  });
});
