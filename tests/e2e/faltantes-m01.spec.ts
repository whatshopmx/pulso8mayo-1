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
  readConfigChangeLogs: (companyId: string) => Promise<Array<{
    companyId: string; userId: string; fieldName: string;
    oldValue: unknown; newValue: unknown; performedAt: Date; reason: string | null;
  }>>;
  readCompanyRow: (companyId: string) => Promise<{ name: string; taxId: string | null } | null>;
  readBranchRow: (branchId: string) => Promise<{
    name: string; active: boolean | null; companyId: string; address: string | null;
    managerId: string | null; operatingHours: unknown; location: unknown;
  } | null>;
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
              address: branches.address, managerId: branches.managerId,
              operatingHours: branches.operatingHours, location: branches.location })
            .from(branches)
            .where(eq(branches.id, branchId));
          return rows[0] ?? null;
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
      expect((await page.request.post(`${m01Env.baseURL}/api/branches`, {
        data: { name: "Responsable ajeno", managerId: m01Env.actors.ownerB.id },
      })).status()).toBe(400);
      const afterInvalidManager = await page.request.get(`${m01Env.baseURL}/api/branches`);
      expect(afterInvalidManager.status()).toBe(200);
      expect((await afterInvalidManager.json()).data.map((branch: { id: string }) => branch.id)).toEqual([m01Env.branchA1Id]);

      const createBranch = await page.request.post(`${m01Env.baseURL}/api/branches`, {
        data: { name: "Sucursal Polanco", code: "POL", address: "Masaryk 100",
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
        data: { managerId: m01Env.actors.ownerB.id },
      });
      expect([400, 403]).toContain(foreignManager.status());
      expect((await m01Env.readBranchRow(newBranchId))?.managerId).toBe(m01Env.actors.gerenteA.id);
      const branchesPage = await page.goto(`${m01Env.baseURL}/dashboard/company/branches`);
      expect(branchesPage?.status()).toBe(200);
      await expect(page.getByText("Sucursal Polanco", { exact: true }).first()).toBeVisible();

      const patchBranch = await page.request.patch(`${m01Env.baseURL}/api/branches/${newBranchId}`, {
        data: { name: "Sucursal Polanco VIP" },
      });
      expect(patchBranch.status()).toBe(200);
      expect((await m01Env.readBranchRow(newBranchId))?.name).toBe("Sucursal Polanco VIP");
      await page.reload();
      await expect(page.getByText("Sucursal Polanco VIP", { exact: true }).first()).toBeVisible();

      const delBranch = await page.request.delete(`${m01Env.baseURL}/api/branches/${newBranchId}`);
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
      expect([financeConfigRead.status(), financeConfigWrite.status()]).toEqual([403, 403]);
      expect((await pageF.request.get(`${m01Env.baseURL}/api/company/operating-config/history`)).status()).toBe(403);
      expect((await m01Env.readOperatingConfig(m01Env.companyAId))?.managerAuthLimitCents).toBe(250000);
      await loginFaltantes(pageE, m01Env.baseURL, m01Env.actors.empA);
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
      const crossPatch = await pageB.request.patch(`${m01Env.baseURL}/api/branches/${m01Env.branchA1Id}`, { data: { name: "Cross" } });
      expect([403, 404]).toContain(crossPatch.status());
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
});
