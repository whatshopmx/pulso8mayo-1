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
  users,
  workflowInstances,
  workflowInstanceSteps,
  workflowSchedules,
  workflowTemplates,
} from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";
import { loginFaltantes } from "../support/faltantes-auth";

type M03Actor = {
  id: string;
  accountId: string;
  companyId: string;
  branchId: string | null;
  role: "OWNER" | "GERENTE" | "EMPLEADO";
  email: string;
  password: string;
};

type M03Env = {
  baseURL: string;
  companyAId: string;
  companyBId: string;
  branchAId: string;
  branchBId: string;
  actors: {
    ownerA: M03Actor;
    gerenteB: M03Actor;
    empA: M03Actor;
    ownerB: M03Actor;
  };
  readTemplateRow: (id: string) => Promise<{ name: string; companyId: string } | null>;
  readScheduleRow: (id: string) => Promise<{ title: string; frequency: string; branchId: string } | null>;
  readInstanceRow: (id: string) => Promise<{ status: string; completedAt: Date | null } | null>;
  countCompletedSteps: (instanceId: string) => Promise<number>;
};

const test = base.extend<object, { m03Env: M03Env }>({
  m03Env: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-10 requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-10 refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // Current branches projection + functional profiles table for this disposable 0158 fixture.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      await database.owner.execute(sql`CREATE TABLE IF NOT EXISTS user_functional_profiles (
        user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        company_id uuid NOT NULL, profile text NOT NULL, updated_at timestamptz DEFAULT now()
      )`);
      const companyAId = randomUUID();
      const companyBId = randomUUID();
      const branchAId = randomUUID();
      const branchBId = randomUUID();
      const now = new Date();

      const makeActor = (
        label: string,
        companyId: string,
        branchId: string | null,
        role: "OWNER" | "GERENTE" | "EMPLEADO",
      ): M03Actor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          branchId,
          role,
          email: `cf10-${label}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
        };
      };

      const ownerA = makeActor("owner-a", companyAId, branchAId, "OWNER");
      const gerenteB = makeActor("gerente-b", companyAId, branchBId, "GERENTE");
      const empA = makeActor("emp-a", companyAId, branchAId, "EMPLEADO");
      const ownerB = makeActor("owner-b", companyBId, null, "OWNER");

      const allActors = [ownerA, gerenteB, empA, ownerB];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF10 Empresa Workflows A" },
          { id: companyBId, name: "CF10 Empresa Workflows B" },
        ]);
        await tx.insert(branches).values([
          { id: branchAId, companyId: companyAId, name: "Sucursal A", code: "S0A", active: true },
          { id: branchBId, companyId: companyAId, name: "Sucursal B", code: "S0B", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.branchId,
            role: a.role,
            email: a.email,
            name: `CF10 ${a.role}`,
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

      await provide({
        baseURL: server.baseURL,
        companyAId,
        companyBId,
        branchAId,
        branchBId,
        actors: { ownerA, gerenteB, empA, ownerB },
        readTemplateRow: async (id: string) => {
          const rows = await database.owner
            .select({ name: workflowTemplates.name, companyId: workflowTemplates.companyId })
            .from(workflowTemplates)
            .where(eq(workflowTemplates.id, id));
          return rows[0] ?? null;
        },
        readScheduleRow: async (id: string) => {
          const rows = await database.owner
            .select({
              title: workflowSchedules.title,
              frequency: workflowSchedules.frequency,
              branchId: workflowSchedules.branchId,
            })
            .from(workflowSchedules)
            .where(eq(workflowSchedules.id, id));
          return rows[0] ?? null;
        },
        readInstanceRow: async (id: string) => {
          const rows = await database.owner
            .select({ status: workflowInstances.status, completedAt: workflowInstances.completedAt })
            .from(workflowInstances)
            .where(eq(workflowInstances.id, id));
          return rows[0] ?? null;
        },
        countCompletedSteps: async (instanceId: string) => {
          const rows = await database.owner
            .select({ status: workflowInstanceSteps.status })
            .from(workflowInstanceSteps)
            .where(eq(workflowInstanceSteps.instanceId, instanceId));
          return rows.filter((r) => r.status === "COMPLETED").length;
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

test.describe.serial("CF-10 — Aceptación M03: Workflows y ejecución operativa (03.01–03.07)", () => {
  let createdTemplateId = "";
  let createdScheduleId = "";

  test("03.01/03.02/03.04/03.05/03.06: Builder -> Schedule -> Execute -> Complete steps con oráculos SQL y casos error/vacío", async ({ browser, m03Env }) => {
    const ctx = await browser.newContext({ baseURL: m03Env.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      await loginFaltantes(page, m03Env.baseURL, m03Env.actors.ownerA);

      // UI de workflows accesible para OWNER
      await page.goto(`${m03Env.baseURL}/dashboard/workflows`);
      await expect(page.getByText(/403 · Acceso denegado/i)).toHaveCount(0);

      // 03.01 — Caso error + creación real de plantilla operativa de 2 pasos
      expect((await page.request.post(`${m03Env.baseURL}/api/workflows/templates`, { data: {} })).status()).toBe(400);

      const createTpl = await page.request.post(`${m03Env.baseURL}/api/workflows/templates`, {
        data: {
          name: "Apertura de Cocina M03",
          description: "Checklist diario de apertura",
          category: "OPERACIONES",
          steps: [
            { id: "step-check-1", title: "Encender equipos", type: "CHECKBOX", required: true },
            { id: "step-note-2", title: "Observaciones", type: "TEXT", required: true },
          ],
        },
      });
      expect([200, 201]).toContain(createTpl.status());
      const tplJson = await createTpl.json();
      createdTemplateId = (tplJson.data?.id ?? tplJson.id) as string;
      expect(createdTemplateId).toBeTruthy();

      const tplRow = await m03Env.readTemplateRow(createdTemplateId);
      expect(tplRow?.name).toBe("Apertura de Cocina M03");
      expect(tplRow?.companyId).toBe(m03Env.companyAId);

      // 03.04 — Schedules: error sin branchId / payload vacío + alta DAILY persistida en SQL
      expect((await page.request.get(`${m03Env.baseURL}/api/workflows/schedules`)).status()).toBe(400);
      expect((await page.request.post(`${m03Env.baseURL}/api/workflows/schedules`, { data: {} })).status()).toBe(400);

      const createSched = await page.request.post(`${m03Env.baseURL}/api/workflows/schedules`, {
        data: {
          templateId: createdTemplateId,
          branchId: m03Env.branchAId,
          assignmentType: "USER",
          assignedUserId: m03Env.actors.empA.id,
          frequency: "DAILY",
          timeOfDay: "07:00",
          startDate: new Date().toISOString(),
          title: "Rutina Apertura Diaria M03",
          priority: "HIGH",
        },
      });
      expect(createSched.status()).toBe(201);
      const schedJson = await createSched.json();
      const scheduleId = schedJson.data?.id as string;
      createdScheduleId = scheduleId;
      expect(scheduleId).toBeTruthy();

      const schedRow = await m03Env.readScheduleRow(scheduleId);
      expect(schedRow?.title).toBe("Rutina Apertura Diaria M03");
      expect(schedRow?.frequency).toBe("DAILY");
      expect(schedRow?.branchId).toBe(m03Env.branchAId);

      const listSched = await page.request.get(`${m03Env.baseURL}/api/workflows/schedules?branchId=${m03Env.branchAId}`);
      expect(listSched.status()).toBe(200);
      expect(await listSched.text()).toContain("Rutina Apertura Diaria M03");

      // 03.05 + 03.06 — Ejecución real: error plantilla inexistente (404), arranque y cierre de 2 pasos
      expect(
        (
          await page.request.post(`${m03Env.baseURL}/api/workflows/execute`, {
            data: { templateId: randomUUID(), branchId: m03Env.branchAId },
          })
        ).status(),
      ).toBe(404);

      const execResp = await page.request.post(`${m03Env.baseURL}/api/workflows/execute`, {
        data: { templateId: createdTemplateId, branchId: m03Env.branchAId },
      });
      expect([200, 201]).toContain(execResp.status());
      const execJson = await execResp.json();
      const execId = (execJson.id ?? execJson.data?.id) as string;
      expect(execId).toBeTruthy();

      // Completar los 2 pasos vía API real
      const step1 = await page.request.patch(`${m03Env.baseURL}/api/workflows/executions/${execId}/steps/step-check-1`, {
        data: { status: "COMPLETED", value: true },
      });
      expect(step1.status()).toBe(200);

      const step2 = await page.request.patch(`${m03Env.baseURL}/api/workflows/executions/${execId}/steps/step-note-2`, {
        data: { status: "COMPLETED", value: "Cocina lista para servicio" },
      });
      expect(step2.status()).toBe(200);

      // Oráculos SQL: instancia COMPLETED + 2 pasos COMPLETED
      const instanceRow = await m03Env.readInstanceRow(execId);
      expect(instanceRow?.status).toBe("COMPLETED");
      expect(instanceRow?.completedAt).not.toBeNull();
      expect(await m03Env.countCompletedSteps(execId)).toBe(2);

      // 03.03 — Assignments: vacío inicial (200) y validación de página inválida (400)
      const assignList = await page.request.get(`${m03Env.baseURL}/api/workflows/assignments`);
      expect(assignList.status()).toBe(200);
      expect((await page.request.get(`${m03Env.baseURL}/api/workflows/assignments?page=0`)).status()).toBe(400);
      expect((await page.request.get(`${m03Env.baseURL}/api/workflows/assignments/stats`)).status()).toBe(200);
    } finally {
      await ctx.close();
    }
  });

  test("03.01/03.03/03.04/03.05: Permisos negativos (EMPLEADO, GERENTE de otra sucursal) y aislamiento entre empresas (OWNER_B)", async ({ browser, m03Env }) => {
    const ctxEmp = await browser.newContext({ baseURL: m03Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxGerB = await browser.newContext({ baseURL: m03Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxOwnerB = await browser.newContext({ baseURL: m03Env.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      // EMPLEADO: no puede crear plantillas (workflows:create -> 403), ni crear schedules, ni lanzar ejecución, ni consultar asignaciones de otro usuario
      const pageE = await ctxEmp.newPage();
      await loginFaltantes(pageE, m03Env.baseURL, m03Env.actors.empA);
      expect(
        (
          await pageE.request.post(`${m03Env.baseURL}/api/workflows/templates`, {
            data: { name: "Plantilla no autorizada", category: "OPERACIONES" },
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await pageE.request.post(`${m03Env.baseURL}/api/workflows/schedules`, {
            data: {
              templateId: createdTemplateId,
              branchId: m03Env.branchAId,
              assignmentType: "MANUAL",
              frequency: "DAILY",
              timeOfDay: "08:00",
              startDate: new Date().toISOString(),
              title: "No autorizado",
              priority: "MEDIUM",
            },
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await pageE.request.post(`${m03Env.baseURL}/api/workflows/execute`, {
            data: { templateId: createdTemplateId, branchId: m03Env.branchAId },
          })
        ).status(),
      ).toBe(403);
      expect(
        (await pageE.request.get(`${m03Env.baseURL}/api/workflows/assignments?userId=${m03Env.actors.ownerA.id}`)).status(),
      ).toBe(403);

      // GERENTE Sucursal B: no puede leer/crear schedules ni lanzar ejecución en Sucursal A (403)
      const pageGB = await ctxGerB.newPage();
      await loginFaltantes(pageGB, m03Env.baseURL, m03Env.actors.gerenteB);
      expect(
        (await pageGB.request.get(`${m03Env.baseURL}/api/workflows/schedules?branchId=${m03Env.branchAId}`)).status(),
      ).toBe(403);
      expect(
        (
          await pageGB.request.post(`${m03Env.baseURL}/api/workflows/schedules`, {
            data: {
              templateId: createdTemplateId,
              branchId: m03Env.branchAId,
              assignmentType: "MANUAL",
              frequency: "DAILY",
              timeOfDay: "08:00",
              startDate: new Date().toISOString(),
              title: "Sucursal ajena",
              priority: "MEDIUM",
            },
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await pageGB.request.post(`${m03Env.baseURL}/api/workflows/execute`, {
            data: { templateId: createdTemplateId, branchId: m03Env.branchAId },
          })
        ).status(),
      ).toBe(403);

      // OWNER_B (Empresa B): catálogo vacío sin fuga de plantillas de Empresa A y rechazo en schedules/ejecución ajenos
      const pageB = await ctxOwnerB.newPage();
      await pageB.waitForTimeout(10_500);
      await loginFaltantes(pageB, m03Env.baseURL, m03Env.actors.ownerB);
      const tplsB = await pageB.request.get(`${m03Env.baseURL}/api/workflows/templates`);
      expect(tplsB.status()).toBe(200);
      expect((await tplsB.json()).data).toEqual([]);
      expect(
        [400, 403, 404],
      ).toContain((await pageB.request.get(`${m03Env.baseURL}/api/workflows/schedules/${createdScheduleId}`)).status());
      expect(
        [400, 403, 404],
      ).toContain((await pageB.request.delete(`${m03Env.baseURL}/api/workflows/schedules/${createdScheduleId}`)).status());
      expect(await m03Env.readScheduleRow(createdScheduleId)).not.toBeNull();
      expect(
        (
          await pageB.request.post(`${m03Env.baseURL}/api/workflows/execute`, {
            data: { templateId: createdTemplateId, branchId: m03Env.branchAId },
          })
        ).status(),
      ).toBe(404);
    } finally {
      await ctxEmp.close();
      await ctxGerB.close();
      await ctxOwnerB.close();
    }
  });
});
