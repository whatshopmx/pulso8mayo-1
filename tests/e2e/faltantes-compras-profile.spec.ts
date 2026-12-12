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
  inventoryItems,
  purchaseOrders,
  suppliers,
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

type ComprasEnv = {
  baseURL: string;
  companyA: { id: string; branchId: string; supplierId: string; itemId: string };
  companyB: { id: string; branchId: string };
  actors: {
    comprasA: FunctionalActor;
    finanzasA: FunctionalActor;
    rhA: FunctionalActor;
    comprasB: FunctionalActor;
  };
  countPOs: (companyId: string) => Promise<number>;
  readPOState: (poId: string) => Promise<{ status: string | null; approvedBy: string | null } | null>;
};

const test = base.extend<object, { comprasEnv: ComprasEnv }>({
  comprasEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-05.d requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-05.d refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // Current branches projection, scoped to this disposable 0158 fixture.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      await database.owner.execute(sql.raw(readFileSync("drizzle/0197_qsr_inv06_shelf_sort_order.sql", "utf8")));
      // Current PO quantities are decimal; keep the historical baseline unchanged.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0188_inv_rem04_po_receiving_quantities_decimal.sql", "utf8")));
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
      const supplierA = randomUUID();
      const itemA = randomUUID();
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

      const comprasA = makeActor(companyAId, "COMPRAS");
      const finanzasA = makeActor(companyAId, "FINANZAS");
      const rhA = makeActor(companyAId, "RH");
      const comprasB = makeActor(companyBId, "COMPRAS");
      const allActors = [comprasA, finanzasA, rhA, comprasB];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values([
          { id: companyAId, name: "CF05D Empresa A" },
          { id: companyBId, name: "CF05D Empresa B" },
        ]);
        await tx.insert(branches).values([
          { id: branchA1, companyId: companyAId, name: "Sucursal Compras A1", code: "CA1", active: true },
          { id: branchB1, companyId: companyBId, name: "Sucursal Compras B1", code: "CB1", active: true },
        ]);
        await tx.insert(suppliers).values([
          { id: supplierA, companyId: companyAId, name: "Proveedor Abasto A", active: true },
        ]);
        await tx.insert(inventoryItems).values([
          { id: itemA, companyId: companyAId, name: "Tomate Saladet", unit: "KG", active: true },
        ]);
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId: a.companyId,
            role: "ADMIN" as const,
            email: a.email,
            name: `CF05D ${a.profile}`,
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

      console.info("AF-02 purchasing fixture", JSON.stringify({
        companies: [companyAId, companyBId], branches: [branchA1, branchB1],
        actors: allActors.map(({ id, companyId, profile }) => ({ id, companyId, profile })),
      }));
      await provide({
        baseURL: server.baseURL,
        companyA: { id: companyAId, branchId: branchA1, supplierId: supplierA, itemId: itemA },
        companyB: { id: companyBId, branchId: branchB1 },
        actors: { comprasA, finanzasA, rhA, comprasB },
        countPOs: async (companyId) => {
          const rows = await database.owner
            .select({ count: sql<number>`count(*)::int` })
            .from(purchaseOrders)
            .where(eq(purchaseOrders.companyId, companyId));
          return rows[0].count;
        },
        readPOState: async (poId) => {
          const rows = await database.owner
            .select({ status: purchaseOrders.status, approvedBy: purchaseOrders.approvedBy })
            .from(purchaseOrders)
            .where(eq(purchaseOrders.id, poId))
            .limit(1);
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

let createdPoId = "";
let createdPoNumber = "";

test("CF-05.d: COMPRAS crea y consulta OC en UI/API/SQL pero no puede aprobar ni pagar", async ({ page, comprasEnv }) => {
  const { baseURL, companyA, actors, countPOs, readPOState } = comprasEnv;

  await loginFaltantes(page, baseURL, actors.comprasA);

  // AF-02 / 19.6: no fallback array may manufacture a passing empty state.
  const empty = await page.request.get(`${baseURL}/api/inventory/purchase-orders`);
  expect(empty.status()).toBe(200);
  expect((await empty.json()).orders).toEqual([]);
  const invalid = await page.request.post(`${baseURL}/api/inventory/purchase-orders`, {
    data: { supplierId: companyA.supplierId, branchId: companyA.branchId, items: [] },
  });
  expect(invalid.status()).toBe(400);
  expect(await countPOs(companyA.id)).toBe(0);

  // Crear OC vía API real
  const createRes = await page.request.post(`${baseURL}/api/inventory/purchase-orders`, {
    data: {
      supplierId: companyA.supplierId,
      branchId: companyA.branchId,
      notes: "Pedido semanal CF-05.d",
      items: [{ itemId: companyA.itemId, orderedQuantity: 10, unitCost: 2500 }],
    },
  });
  expect(createRes.status()).toBe(201);
  const created = await createRes.json();
  createdPoId = created.id ?? created.po?.id;
  createdPoNumber = created.poNumber ?? created.po?.poNumber ?? "";
  expect(createdPoId).toBeTruthy();

  // Oráculo SQL: 1 OC creada en estado DRAFT sin aprobador
  expect(await countPOs(companyA.id)).toBe(1);
  expect(await readPOState(createdPoId)).toEqual({ status: "DRAFT", approvedBy: null });

  // UI real de Órdenes de Compra muestra el proveedor / OC recién creada
  await page.goto(`${baseURL}/dashboard/inventory/purchase-orders`);
  await expect(page.getByText(createdPoNumber || "Proveedor Abasto A").first()).toBeVisible();

  // Separación crear vs aprobar: COMPRAS intenta aprobar su OC -> 403 sin cambiar estado
  const approveAttempt = await page.request.patch(`${baseURL}/api/inventory/purchase-orders/${createdPoId}`, {
    data: { action: "approve" },
  });
  expect(approveAttempt.status()).toBe(403);
  expect(await readPOState(createdPoId)).toEqual({ status: "DRAFT", approvedBy: null });

  // Separación compras vs finanzas/pagos: COMPRAS recibe 403 en presupuestos
  const budgetAttempt = await page.request.get(`${baseURL}/api/budgets`);
  expect(budgetAttempt.status()).toBe(403);

  expect((await page.request.post(`${baseURL}/api/auth/sign-out`, {
    headers: { origin: baseURL }, data: {},
  })).status()).toBe(200);
  expect((await page.request.get(`${baseURL}/api/inventory/purchase-orders`)).status()).toBe(401);
});

test("CF-05.d: FINANZAS y RH no pueden crear/editar OC; FINANZAS conserva lectura y aprobación separada", async ({ page, comprasEnv }) => {
  const { baseURL, companyA, actors, countPOs, readPOState } = comprasEnv;
  const forgedHeaders = { "x-functional-profile": "COMPRAS", "x-user-role": "OWNER" };

  // FINANZAS: bloqueado para crear o editar OC, permitido para leerla
  await loginFaltantes(page, baseURL, actors.finanzasA);

  const finCreate = await page.request.post(`${baseURL}/api/inventory/purchase-orders`, {
    headers: forgedHeaders,
    data: {
      supplierId: companyA.supplierId,
      branchId: companyA.branchId,
      items: [{ itemId: companyA.itemId, orderedQuantity: 5, unitCost: 1000 }],
    },
  });
  expect(finCreate.status()).toBe(403);
  expect(await countPOs(companyA.id)).toBe(1);

  const finEdit = await page.request.patch(`${baseURL}/api/inventory/purchase-orders/${createdPoId}`, {
    headers: forgedHeaders,
    data: { notes: "Edición prohibida desde Finanzas" },
  });
  expect(finEdit.status()).toBe(403);

  const finRead = await page.request.get(`${baseURL}/api/inventory/purchase-orders/${createdPoId}`);
  expect(finRead.status()).toBe(200);

  await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });

  // RH: bloqueado en lectura, creación y aprobación de OC
  await loginFaltantes(page, baseURL, actors.rhA);

  expect(
    (await page.request.get(`${baseURL}/api/inventory/purchase-orders`, { headers: forgedHeaders })).status(),
  ).toBe(403);

  expect(
    (
      await page.request.post(`${baseURL}/api/inventory/purchase-orders`, {
        headers: forgedHeaders,
        data: {
          supplierId: companyA.supplierId,
          branchId: companyA.branchId,
          items: [{ itemId: companyA.itemId, orderedQuantity: 2, unitCost: 1000 }],
        },
      })
    ).status(),
  ).toBe(403);

  expect(
    (
      await page.request.patch(`${baseURL}/api/inventory/purchase-orders/${createdPoId}`, {
        headers: forgedHeaders,
        data: { action: "approve" },
      })
    ).status(),
  ).toBe(403);

  // Oráculo SQL: sin nuevos documentos ni cambios de estado
  expect(await countPOs(companyA.id)).toBe(1);
  expect(await readPOState(createdPoId)).toEqual({ status: "DRAFT", approvedBy: null });

  await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
});

test("CF-05.d: COMPRAS de Empresa B está aislado y no accede a OCs de Empresa A", async ({ page, comprasEnv }) => {
  const { baseURL, actors } = comprasEnv;

  // Ventana de rate-limit por defecto de Better Auth (3 sign-in/email cada 10s en loopback)
  await page.waitForTimeout(10_500);
  await loginFaltantes(page, baseURL, actors.comprasB);

  const listRes = await page.request.get(`${baseURL}/api/inventory/purchase-orders`);
  expect(listRes.status()).toBe(200);
  const listBody = await listRes.json();
  expect(listBody.orders).toEqual([]);

  const detailRes = await page.request.get(`${baseURL}/api/inventory/purchase-orders/${createdPoId}`);
  expect(detailRes.status()).toBe(404);

  await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
});
