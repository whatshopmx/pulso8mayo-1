import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parse } from "dotenv";
import { hashPassword } from "better-auth/crypto";
import { sql } from "drizzle-orm";
import { test as base, expect, type Page } from "@playwright/test";
import { account, branches, companies, users } from "@/lib/db/schema";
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

type NavEnv = {
  baseURL: string;
  actors: {
    finanzas: FunctionalActor;
    compras: FunctionalActor;
    rh: FunctionalActor;
  };
};

const test = base.extend<object, { navEnv: NavEnv }>({
  navEnv: [async ({}, provide) => {
    process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
    if (!process.env.TEST_DATABASE_URL) throw new Error("CF-05.f requires TEST_DATABASE_URL");
    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map((file) => parse(readFileSync(file)));
    const localEnv: Record<string, string> = Object.assign({}, ...dotenvLayers);
    const host = (value: string) => new URL(value).hostname.replace(/-pooler(?=\.)/, "");
    for (const candidate of [process.env.DATABASE_URL, ...dotenvLayers.map((layer) => layer.DATABASE_URL)]) {
      if (candidate && host(candidate) === host(process.env.TEST_DATABASE_URL)) {
        throw new Error("CF-05.f refuses to run on the operational endpoint");
      }
    }

    const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
    let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;
    try {
      // Current branches projection, scoped to this disposable 0158 fixture.
      await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
      await database.owner.execute(sql.raw(readFileSync("drizzle/0197_qsr_inv06_shelf_sort_order.sql", "utf8")));
      await database.owner.execute(sql`
        CREATE TABLE IF NOT EXISTS user_functional_profiles (
          user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          company_id uuid NOT NULL,
          profile text NOT NULL,
          updated_at timestamptz DEFAULT now()
        )
      `);

      const companyId = randomUUID();
      const branchId = randomUUID();
      const now = new Date();

      const makeActor = (profile: "FINANZAS" | "COMPRAS" | "RH"): FunctionalActor => {
        const id = randomUUID();
        return {
          id,
          accountId: randomUUID(),
          companyId,
          profile,
          email: `nav-${profile.toLowerCase()}-${id}@example.invalid`,
          password: `Synthetic-${randomUUID()}`,
        };
      };

      const finanzas = makeActor("FINANZAS");
      const compras = makeActor("COMPRAS");
      const rh = makeActor("RH");
      const allActors = [finanzas, compras, rh];
      const hashed = await Promise.all(allActors.map((a) => hashPassword(a.password)));

      await database.owner.transaction(async (tx) => {
        await tx.insert(companies).values({ id: companyId, name: "CF05F Empresa Nav" });
        await tx.insert(branches).values({ id: branchId, companyId, name: "Sucursal Nav 1", code: "NV1", active: true });
        await tx.insert(users).values(
          allActors.map((a) => ({
            id: a.id,
            companyId,
            role: "ADMIN" as const,
            email: a.email,
            name: `CF05F ${a.profile}`,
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

      await provide({ baseURL: server.baseURL, actors: { finanzas, compras, rh } });
    } finally {
      try {
        await server?.close();
      } finally {
        await database.close();
      }
    }
  }, { scope: "worker", timeout: 240_000 }],
});

async function collectSidebarHrefs(page: Page, sidebarSelector: string): Promise<string[]> {
  const sidebar = page.locator(sidebarSelector).first();
  const triggers = sidebar.locator('[data-slot="collapsible-trigger"]');
  const count = await triggers.count();
  for (let i = 0; i < count; i++) {
    const el = triggers.nth(i);
    const expanded = await el.getAttribute("aria-expanded");
    if (expanded === "false") {
      await el.click();
    }
  }
  return sidebar.locator("a[href]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("href") || ""),
  );
}

async function verifyProfileNavigation(
  page: Page,
  baseURL: string,
  actor: FunctionalActor,
  expected: {
    allowedPath: string;
    deniedPaths: string[];
    expectedSidebarPrefix: string;
    forbiddenSidebarPrefixes: string[];
  },
) {
  // 1. Escritorio (1280x800)
  await page.setViewportSize({ width: 1280, height: 800 });
  await loginFaltantes(page, baseURL, actor);
  await page.goto(`${baseURL}${expected.allowedPath}`);
  await expect(page.locator('[data-sidebar="sidebar"]').first()).toBeVisible();

  const desktopHrefs = await collectSidebarHrefs(page, '[data-sidebar="sidebar"]');
  expect(desktopHrefs.some((h) => h.startsWith(expected.expectedSidebarPrefix))).toBe(true);
  for (const forbidden of expected.forbiddenSidebarPrefixes) {
    expect(desktopHrefs.some((h) => h === forbidden || h.startsWith(`${forbidden}/`))).toBe(false);
  }

  // 2. Móvil (390x844): abrir menú lateral móvil y verificar misma política
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseURL}${expected.allowedPath}`);
  const mobileTrigger = page.locator('[data-sidebar="trigger"]').first();
  await expect(mobileTrigger).toBeVisible();
  await mobileTrigger.click();
  await expect(page.locator('[data-sidebar="sidebar"][data-mobile="true"]')).toBeVisible();

  const mobileHrefs = await collectSidebarHrefs(page, '[data-sidebar="sidebar"][data-mobile="true"]');
  expect(mobileHrefs.some((h) => h.startsWith(expected.expectedSidebarPrefix))).toBe(true);
  for (const forbidden of expected.forbiddenSidebarPrefixes) {
    expect(mobileHrefs.some((h) => h === forbidden || h.startsWith(`${forbidden}/`))).toBe(false);
  }

  // 3. Protección de URL directa en servidor (proxy.ts -> 403 · Acceso denegado)
  const okRes = await page.request.get(`${baseURL}${expected.allowedPath}`);
  expect(okRes.status()).toBe(200);

  for (const deniedPath of expected.deniedPaths) {
    const res = await page.request.get(`${baseURL}${deniedPath}`);
    expect(res.status()).toBe(403);
    expect(await res.text()).toContain("403 · Acceso denegado");
  }

  await page.request.post(`${baseURL}/api/auth/sign-out`, { headers: { origin: baseURL }, data: {} });
}

test("CF-05.f: FINANZAS ve solo navegación financiera en escritorio/móvil y URLs de Compras/RH devuelven 403", async ({ page, navEnv }) => {
  await verifyProfileNavigation(page, navEnv.baseURL, navEnv.actors.finanzas, {
    allowedPath: "/dashboard/budgets",
    deniedPaths: ["/dashboard/employees", "/dashboard/labor/payroll", "/dashboard/inventory/purchase-orders"],
    expectedSidebarPrefix: "/dashboard/finance",
    forbiddenSidebarPrefixes: ["/dashboard/employees", "/dashboard/labor", "/dashboard/inventory"],
  });
});

test("CF-05.f: COMPRAS ve solo navegación de inventario/compras en escritorio/móvil y URLs de Finanzas/RH devuelven 403", async ({ page, navEnv }) => {
  await verifyProfileNavigation(page, navEnv.baseURL, navEnv.actors.compras, {
    allowedPath: "/dashboard/inventory/purchase-orders",
    deniedPaths: ["/dashboard/budgets", "/dashboard/finance", "/dashboard/employees", "/dashboard/labor/payroll"],
    expectedSidebarPrefix: "/dashboard/inventory",
    forbiddenSidebarPrefixes: ["/dashboard/finance", "/dashboard/budgets", "/dashboard/employees", "/dashboard/labor"],
  });
});

test("CF-05.f: RH ve solo navegación laboral/nómina en escritorio/móvil y URLs de Finanzas/Compras devuelven 403", async ({ page, navEnv }) => {
  await verifyProfileNavigation(page, navEnv.baseURL, navEnv.actors.rh, {
    allowedPath: "/dashboard/employees",
    deniedPaths: ["/dashboard/budgets", "/dashboard/finance", "/dashboard/inventory/purchase-orders"],
    expectedSidebarPrefix: "/dashboard/employees",
    forbiddenSidebarPrefixes: ["/dashboard/finance", "/dashboard/budgets", "/dashboard/inventory"],
  });
});
