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
  evidence,
  users,
  workflowInstances,
} from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "../integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "../integration/helpers/sales-runtime-next-server";
import { loginFaltantes } from "../support/faltantes-auth";

type M04Actor = {
  id: string;
  accountId: string;
  companyId: string;
  branchId: string | null;
  role: "OWNER" | "GERENTE" | "EMPLEADO";
  email: string;
  password: string;
};

type M04Env = {
  baseURL: string;
  companyAId: string;
  companyBId: string;
  branchAId: string;
  branchBId: string;
  actors: {
    ownerA: M04Actor;
    gerenteA: M04Actor;
    gerenteB: M04Actor;
    empA: M04Actor;
    ownerB: M04Actor;
  };
  readReviewState: (instanceId: string) => Promise<{
    reviewStatus: string | null;
    reviewedBy: string | null;
    reviewedAt: Date | null;
  } | null>;
  countCanonicalEvidence: (companyId: string) => Promise<number>;
};

const test = base.extend<object, { m04Env: M04Env }>({
  m04Env: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-11 requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-11 refuses to run on the operational endpoint");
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
      ): M04Actor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          branchId,
          role,
          email: `cf11-${label}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
        };
      };

      const ownerA = makeActor("owner-a", companyAId, branchAId, "OWNER");
      const gerenteA = makeActor("gerente-a", companyAId, branchAId, "GERENTE");
      const gerenteB = makeActor("gerente-b", companyAId, branchBId, "GERENTE");
      const empA = makeActor("emp-a", companyAId, branchAId, "EMPLEADO");
      const ownerB = makeActor("owner-b", companyBId, null, "OWNER");

      const allActors = [ownerA, gerenteA, gerenteB, empA, ownerB];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF11 Empresa Evidencia A" },
          { id: companyBId, name: "CF11 Empresa Evidencia B" },
        ]);
        await tx.insert(branches).values([
          { id: branchAId, companyId: companyAId, name: "Sucursal Evidencia A", code: "EVA", active: true },
          { id: branchBId, companyId: companyAId, name: "Sucursal Evidencia B", code: "EVB", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            branchId: a.branchId,
            role: a.role,
            email: a.email,
            name: `CF11 ${a.role}`,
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
        actors: { ownerA, gerenteA, gerenteB, empA, ownerB },
        readReviewState: async (instanceId: string) => {
          const rows = await database.owner
            .select({
              reviewStatus: workflowInstances.reviewStatus,
              reviewedBy: workflowInstances.reviewedBy,
              reviewedAt: workflowInstances.reviewedAt,
            })
            .from(workflowInstances)
            .where(eq(workflowInstances.id, instanceId));
          return rows[0] ?? null;
        },
        countCanonicalEvidence: async (companyId: string) => {
          const rows = await database.owner
            .select({ id: evidence.id })
            .from(evidence)
            .where(eq(evidence.companyId, companyId));
          return rows.length;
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

test.describe.serial("CF-11 — Aceptación M04: Evidencia y verificación (04.01–04.08)", () => {
  let completedExecutionId = "";

  test("04.01/04.04/04.05/04.06/04.07/04.08: Captura de foto/temperatura/texto, historial canónico, validación AI y Human Review", async ({ browser, m04Env }) => {
    const ctx = await browser.newContext({ baseURL: m04Env.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      await loginFaltantes(page, m04Env.baseURL, m04Env.actors.ownerA);

      // UI de evidencia accesible para OWNER
      await page.goto(`${m04Env.baseURL}/dashboard/evidence`);
      await expect(page.getByText(/403 · Acceso denegado/i)).toHaveCount(0);

      // 04.08 — Caso vacío inicial
      const emptyEvi = await page.request.get(`${m04Env.baseURL}/api/workflows/evidence`);
      expect(emptyEvi.status()).toBe(200);
      const emptyJson = await emptyEvi.json();
      expect((emptyJson.evidence ?? emptyJson.data ?? []).length).toBe(0);

      // Crear plantilla con 3 tipos de evidencia: FOTO + TEMPERATURA (NUMBER) + TEXTO
      const tplResp = await page.request.post(`${m04Env.baseURL}/api/workflows/templates`, {
        data: {
          name: "Inspección Evidencia M04",
          description: "Validación foto, temperatura y checklist",
          category: "CALIDAD",
          steps: [
            { id: "step-photo", title: "Foto cámara fría", type: "PHOTO", required: true },
            { id: "step-temp", title: "Temperatura (°C)", type: "NUMBER", required: true },
            { id: "step-text", title: "Observación checklist", type: "TEXT", required: true },
          ],
        },
      });
      expect([200, 201]).toContain(tplResp.status());
      const tplJson = await tplResp.json();
      const templateId = (tplJson.data?.id ?? tplJson.id) as string;

      const execResp = await page.request.post(`${m04Env.baseURL}/api/workflows/execute`, {
        data: { templateId, branchId: m04Env.branchAId },
      });
      expect([200, 201]).toContain(execResp.status());
      const execJson = await execResp.json();
      completedExecutionId = (execJson.id ?? execJson.data?.id) as string;

      // Completar los 3 pasos (foto + temperatura + texto)
      expect(
        (
          await page.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}/steps/step-photo`, {
            data: {
              status: "COMPLETED",
              evidenceUrl: "https://cdn.example.invalid/m04-camara-fria.jpg",
              comment: "Foto evidencia limpieza",
            },
          })
        ).status(),
      ).toBe(200);
      expect(
        (
          await page.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}/steps/step-temp`, {
            data: { status: "COMPLETED", value: 3.5, comment: "Cámara fría a 3.5 C" },
          })
        ).status(),
      ).toBe(200);
      expect(
        (
          await page.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}/steps/step-text`, {
            data: { status: "COMPLETED", value: "Sellos y bitácora conformes" },
          })
        ).status(),
      ).toBe(200);

      // 04.08 — Oráculo SQL en tabla canónica `evidence` + consulta API no vacía
      expect(await m04Env.countCanonicalEvidence(m04Env.companyAId)).toBeGreaterThan(0);
      const eviList = await page.request.get(`${m04Env.baseURL}/api/workflows/evidence`);
      expect(eviList.status()).toBe(200);
      const eviText = await eviList.text();
      expect(eviText).toContain("Inspección Evidencia M04");

      // 04.06 — Contrato AI Verify: 400 ante payload inválido o URL privada (SSRF) y 405 en GET
      expect((await page.request.post(`${m04Env.baseURL}/api/ai/verify`, { data: {} })).status()).toBe(400);
      expect(
        (
          await page.request.post(`${m04Env.baseURL}/api/ai/verify`, {
            data: { photoUrl: "http://127.0.0.1:3000/secret.jpg", prompt: "Check" },
          })
        ).status(),
      ).toBe(400);
      expect((await page.request.get(`${m04Env.baseURL}/api/ai/verify`)).status()).toBe(405);

      // 04.07 — Human Review: SoD (el ejecutor no puede auto-revisarse -> 403), validación de contrato (400), aprobación por revisor independiente (200) y conflicto en reintento (409)
      expect(
        (
          await page.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
            data: { reviewStatus: "INVALID" },
          })
        ).status(),
      ).toBe(400);
      expect(
        (
          await page.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
            data: { reviewStatus: "APPROVED", reviewComment: "Auto-aprobación prohibida" },
          })
        ).status(),
      ).toBe(403);

      // Revisor independiente de la misma sucursal (GERENTE A)
      const ctxReviewer = await browser.newContext({ baseURL: m04Env.baseURL, viewport: { width: 1280, height: 800 } });
      try {
        const pageRev = await ctxReviewer.newPage();
        await loginFaltantes(pageRev, m04Env.baseURL, m04Env.actors.gerenteA);

        expect(
          (
            await pageRev.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
              data: { reviewStatus: "REJECTED" },
            })
          ).status(),
        ).toBe(400);

        const approveResp = await pageRev.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
          data: { reviewStatus: "APPROVED", reviewComment: "Evidencia verificada en M04" },
        });
        expect(approveResp.status()).toBe(200);

        const reviewRow = await m04Env.readReviewState(completedExecutionId);
        expect(reviewRow?.reviewStatus).toBe("APPROVED");
        expect(reviewRow?.reviewedBy).toBe(m04Env.actors.gerenteA.id);
        expect(reviewRow?.reviewedAt).not.toBeNull();

        // Reintento sobre ejecución ya revisada -> 409 ALREADY_REVIEWED sin sobrescribir
        const secondReview = await pageRev.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
          data: { reviewStatus: "REJECTED", reviewComment: "Intento duplicado" },
        });
        expect(secondReview.status()).toBe(409);
        expect((await m04Env.readReviewState(completedExecutionId))?.reviewStatus).toBe("APPROVED");
      } finally {
        await ctxReviewer.close();
      }
    } finally {
      await ctx.close();
    }
  });

  test("04.02/04.03/04.07/04.08: Permisos negativos (EMPLEADO, GERENTE otra sucursal) y aislamiento entre empresas (OWNER_B)", async ({ browser, m04Env }) => {
    const ctxEmp = await browser.newContext({ baseURL: m04Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxGerB = await browser.newContext({ baseURL: m04Env.baseURL, viewport: { width: 1280, height: 800 } });
    const ctxOwnerB = await browser.newContext({ baseURL: m04Env.baseURL, viewport: { width: 1280, height: 800 } });
    try {
      // EMPLEADO: no puede revisar ejecuciones (403) y no ve evidencia ajena en /api/workflows/evidence
      const pageE = await ctxEmp.newPage();
      await loginFaltantes(pageE, m04Env.baseURL, m04Env.actors.empA);
      expect(
        (
          await pageE.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
            data: { reviewStatus: "APPROVED" },
          })
        ).status(),
      ).toBe(403);
      const empEvi = await pageE.request.get(`${m04Env.baseURL}/api/workflows/evidence`);
      expect(empEvi.status()).toBe(200);
      expect(await empEvi.text()).not.toContain("Inspección Evidencia M04");

      // GERENTE Sucursal B: aunque pida ?branchId=branchA, no ve evidencia de Sucursal A y no puede revisar
      // Respeta ventana de rate-limit de Better Auth antes del 4to login (ownerA, gerenteA, empA -> gerenteB)
      const pageGB = await ctxGerB.newPage();
      await pageGB.waitForTimeout(10_500);
      await loginFaltantes(pageGB, m04Env.baseURL, m04Env.actors.gerenteB);
      const gEvi = await pageGB.request.get(`${m04Env.baseURL}/api/workflows/evidence?branchId=${m04Env.branchAId}`);
      expect(gEvi.status()).toBe(200);
      expect(await gEvi.text()).not.toContain("Inspección Evidencia M04");
      expect(
        (
          await pageGB.request.patch(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`, {
            data: { reviewStatus: "APPROVED" },
          })
        ).status(),
      ).toBe(403);

      // OWNER_B (Empresa B): cero evidencia de Empresa A, 404 en ejecución ajena y /api/documents aislado
      const pageB = await ctxOwnerB.newPage();
      await loginFaltantes(pageB, m04Env.baseURL, m04Env.actors.ownerB);
      const bEvi = await pageB.request.get(`${m04Env.baseURL}/api/workflows/evidence`);
      expect(bEvi.status()).toBe(200);
      expect(await bEvi.text()).not.toContain("Inspección Evidencia M04");
      const crossExec = await pageB.request.get(`${m04Env.baseURL}/api/workflows/executions/${completedExecutionId}`);
      expect([400, 403, 404]).toContain(crossExec.status());
      expect(await crossExec.text()).not.toContain("Inspección Evidencia M04");
      expect((await pageB.request.get(`${m04Env.baseURL}/api/documents`)).status()).toBe(200);
    } finally {
      await ctxEmp.close();
      await ctxGerB.close();
      await ctxOwnerB.close();
    }
  });
});
