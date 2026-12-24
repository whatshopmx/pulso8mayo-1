/**
 * RC-15 / CF-38 — Runner de carga concurrente contra Next producción + Neon aislado (NOBYPASSRLS).
 *
 * Uso:
 *   node --use-system-ca node_modules/tsx/dist/cli.mjs scripts/cierre-carga.ts
 *   node --use-system-ca node_modules/tsx/dist/cli.mjs scripts/cierre-carga.ts --scales E1 --duration-sec 10
 *
 * Reglas:
 * - Nunca usa el endpoint operativo (`.env`); exige `TEST_DATABASE_URL` distinto.
 * - Arranca Next con `DATABASE_URL = runtimeUrl` (`NOBYPASSRLS`, grants mínimos RC-12).
 * - Deshabilita todos los proveedores externos.
 * - Mide latencias reales (p50/p95/p99/max), tasa 5xx, fugas multi-tenant y oráculo SQL de sesiones.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parse } from "dotenv";
import { hashPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import { account, branches, companies, sessions, users } from "@/lib/db/schema";
import { createSalesRuntimeDatabase } from "@/tests/integration/helpers/sales-runtime-database";
import { startSalesRuntimeNextServer } from "@/tests/integration/helpers/sales-runtime-next-server";

interface ScaleSpec {
  id: "E1" | "E2" | "E3";
  branchesA: number;
  branchesB: number;
  vus: number;
  durationSec: number;
  readP95TargetMs: number;
  writeP95TargetMs: number;
  max5xxRatePct: number;
}

const DEFAULT_SCALES: ScaleSpec[] = [
  { id: "E1", branchesA: 3, branchesB: 2, vus: 12, durationSec: 180, readP95TargetMs: 500, writeP95TargetMs: 1000, max5xxRatePct: 0 },
  { id: "E2", branchesA: 8, branchesB: 2, vus: 32, durationSec: 300, readP95TargetMs: 800, writeP95TargetMs: 1500, max5xxRatePct: 0 },
  { id: "E3", branchesA: 15, branchesB: 2, vus: 60, durationSec: 300, readP95TargetMs: 1200, writeP95TargetMs: 2500, max5xxRatePct: 0.5 },
];

function parseArgs() {
  const args = process.argv.slice(2);
  let scalesFilter: Set<string> | null = null;
  let durationOverrideSec: number | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--scales" && args[i + 1]) {
      scalesFilter = new Set(args[++i].split(",").map(s => s.trim().toUpperCase()));
    } else if (args[i] === "--duration-sec" && args[i + 1]) {
      durationOverrideSec = Number(args[++i]);
      if (!Number.isFinite(durationOverrideSec) || durationOverrideSec <= 0) {
        throw new Error("--duration-sec must be a positive number");
      }
    }
  }
  const selected = DEFAULT_SCALES
    .filter(s => !scalesFilter || scalesFilter.has(s.id))
    .map(s => (durationOverrideSec ? { ...s, durationSec: durationOverrideSec } : s));
  if (selected.length === 0) throw new Error("No valid scales selected (use E1, E2, E3)");
  return selected;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[Math.max(0, idx)].toFixed(2));
}

function summarizeLatencies(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
  };
}

function extractCookies(res: Response): string {
  const list = res.headers.getSetCookie?.() ?? [];
  if (list.length > 0) return list.map(c => c.split(";")[0]).join("; ");
  const single = res.headers.get("set-cookie");
  return single ? single.split(";")[0] : "";
}

async function signIn(baseURL: string, email: string, password: string) {
  const start = performance.now();
  const res = await fetch(`${baseURL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseURL },
    body: JSON.stringify({ email, password }),
  });
  const ms = performance.now() - start;
  const cookie = extractCookies(res);
  return { status: res.status, ms, cookie };
}

async function signOut(baseURL: string, cookie: string) {
  const start = performance.now();
  const res = await fetch(`${baseURL}/api/auth/sign-out`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseURL, cookie },
    body: JSON.stringify({}),
  });
  const ms = performance.now() - start;
  return { status: res.status, ms };
}

async function runScale(spec: ScaleSpec) {
  console.info(`\n[RC-15] Iniciando ${spec.id}: ${spec.branchesA}+${spec.branchesB} sucursales, ${spec.vus} VUs, ${spec.durationSec}s...`);
  const database = await createSalesRuntimeDatabase({ baseline: "0158", grants: "none" });
  let server: Awaited<ReturnType<typeof startSalesRuntimeNextServer>> | undefined;

  try {
    await database.owner.execute(sql.raw(readFileSync("drizzle/0200_qsr_inv09_branch_type_cedis.sql", "utf8")));
    await database.owner.execute(sql`ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "legal_entity_id" uuid`);

    const quotedRole = `"${database.roleName.replaceAll('"', '""')}"`;
    await database.owner.transaction(async tx => {
      await tx.execute(sql`ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY`);
      await tx.execute(sql`DROP POLICY IF EXISTS "sec05_branches_tenant_isolation" ON public.branches`);
      await tx.execute(sql`
        CREATE POLICY "sec05_branches_tenant_isolation" ON public.branches
        USING (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
        WITH CHECK (company_id = NULLIF(current_setting('app.current_company_id', true), '')::uuid)
      `);
      await tx.execute(sql.raw(`GRANT USAGE ON SCHEMA public TO ${quotedRole}`));
      await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE ON public.users, public.account TO ${quotedRole}`));
      await tx.execute(sql.raw(`GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions, public.verifications TO ${quotedRole}`));
      await tx.execute(sql.raw(`GRANT SELECT ON public.branches TO ${quotedRole}`));
    });

    const companyA = randomUUID();
    const companyB = randomUUID();
    const branchIdsA = Array.from({ length: spec.branchesA }, () => randomUUID());
    const branchIdsB = Array.from({ length: spec.branchesB }, () => randomUUID());
    const branchSetA = new Set<string>(branchIdsA);
    const branchSetB = new Set<string>(branchIdsB);

    const password = `Rc15-${randomUUID()}`;
    const hashed = await hashPassword(password);
    const now = new Date();

    const actors = [
      { id: randomUUID(), accountId: randomUUID(), companyId: companyA, expectedBranches: branchSetA, email: `rc15-a-${randomUUID()}@example.invalid` },
      { id: randomUUID(), accountId: randomUUID(), companyId: companyB, expectedBranches: branchSetB, email: `rc15-b-${randomUUID()}@example.invalid` },
    ];

    await database.owner.transaction(async tx => {
      await tx.insert(companies).values([
        { id: companyA, name: `RC15 ${spec.id} Tenant A` },
        { id: companyB, name: `RC15 ${spec.id} Tenant B` },
      ]);
      await tx.insert(branches).values([
        ...branchIdsA.map((id, idx) => ({ id, companyId: companyA, name: `RC15 ${spec.id} A-${idx + 1}` })),
        ...branchIdsB.map((id, idx) => ({ id, companyId: companyB, name: `RC15 ${spec.id} B-${idx + 1}` })),
      ]);
      await tx.insert(users).values(actors.map(a => ({
        id: a.id, companyId: a.companyId, role: "ADMIN" as const, email: a.email,
        name: `RC15 Admin`, emailVerified: true, createdAt: now, updatedAt: now,
      })));
      await tx.insert(account).values(actors.map(a => ({
        id: a.accountId, userId: a.id, accountId: a.id, providerId: "credential",
        password: hashed, createdAt: now, updatedAt: now,
      })));
    });

    const dotenvFiles = [".env", ".env.production", ".env.local", ".env.production.local"];
    const dotenvLayers = dotenvFiles.filter(existsSync).map(f => parse(readFileSync(f)));
    const inherited = { ...Object.assign({}, ...dotenvLayers), ...process.env };
    const external = Object.fromEntries(
      Object.keys(inherited)
        .filter(k => /DATABASE_URL$/.test(k) || /^(R2_|QSTASH_|UPSTASH_|WASENDER_|WHAPI_|RESEND_|FISCALAPI_|OPENAI_|ANTHROPIC_|INNGEST_)/.test(k))
        .map(k => [k, ""]),
    );

    server = await startSalesRuntimeNextServer(
      { ...database, ownerUrl: database.runtimeUrl },
      { env: { ...external, NODE_OPTIONS: [process.env.NODE_OPTIONS, "--use-system-ca"].filter(Boolean).join(" ") } },
    );

    const readLatencies: number[] = [];
    const writeLatencies: number[] = [];
    let totalRequests = 0;
    let status5xx = 0;
    let unexpectedStatus = 0;
    let networkErrors = 0;
    let crossTenantLeaks = 0;

    // Autentica sesiones base (una por empresa) para lecturas y ciclos auth por VU
    const baseCookies: string[] = [];
    for (const actor of actors) {
      const login = await signIn(server.baseURL, actor.email, password);
      if (login.status !== 200 || !login.cookie) throw new Error(`Base sign-in failed (${login.status})`);
      baseCookies.push(login.cookie);
    }

    const endAt = Date.now() + spec.durationSec * 1000;
    const vuWorkers = Array.from({ length: spec.vus }, async (_, vuIndex) => {
      const actorIdx = vuIndex % 2;
      const actor = actors[actorIdx];
      const baseCookie = baseCookies[actorIdx];
      let iter = 0;

      while (Date.now() < endAt) {
        iter += 1;
        const op = (iter + vuIndex) % 10;
        try {
          if (op === 0) {
            // Escritura crítica: ciclo completo sign-in + sign-out en PostgreSQL
            const inRes = await signIn(server!.baseURL, actor.email, password);
            totalRequests += 1;
            writeLatencies.push(inRes.ms);
            if (inRes.status >= 500) status5xx += 1;
            else if (inRes.status !== 200 || !inRes.cookie) unexpectedStatus += 1;
            else {
              const outRes = await signOut(server!.baseURL, inRes.cookie);
              totalRequests += 1;
              writeLatencies.push(outRes.ms);
              if (outRes.status >= 500) status5xx += 1;
              else if (outRes.status !== 200) unexpectedStatus += 1;
            }
          } else if (op <= 3) {
            // Lectura auth/session
            const start = performance.now();
            const res = await fetch(`${server!.baseURL}/api/auth/get-session`, { headers: { cookie: baseCookie } });
            const ms = performance.now() - start;
            totalRequests += 1;
            readLatencies.push(ms);
            if (res.status >= 500) status5xx += 1;
            else if (res.status !== 200) unexpectedStatus += 1;
            else {
              const payload = (await res.json()) as { user?: { companyId?: string } };
              if (payload.user?.companyId !== actor.companyId) crossTenantLeaks += 1;
            }
          } else {
            // Lectura operativa protegida por RLS: GET /api/branches
            const start = performance.now();
            const res = await fetch(`${server!.baseURL}/api/branches`, { headers: { cookie: baseCookie } });
            const ms = performance.now() - start;
            totalRequests += 1;
            readLatencies.push(ms);
            if (res.status >= 500) status5xx += 1;
            else if (res.status !== 200) unexpectedStatus += 1;
            else {
              const payload = (await res.json()) as { data?: Array<{ id: string }> };
              const ids = (payload.data ?? []).map(b => b.id);
              if (ids.length !== actor.expectedBranches.size || ids.some(id => !actor.expectedBranches.has(id))) {
                crossTenantLeaks += 1;
              }
            }
          }
        } catch {
          totalRequests += 1;
          networkErrors += 1;
        }
      }
    });

    await Promise.all(vuWorkers);

    // Cerrar las sesiones base y comprobar oráculo SQL de sesiones huérfanas
    for (const cookie of baseCookies) {
      await signOut(server.baseURL, cookie);
    }
    const remainingSessions = (await database.owner
      .select({ count: sql<number>`count(*)::int` })
      .from(sessions)
      .where(eq(sessions.userId, actors[0].id)))[0].count
      + (await database.owner
        .select({ count: sql<number>`count(*)::int` })
        .from(sessions)
        .where(eq(sessions.userId, actors[1].id)))[0].count;

    const readStats = summarizeLatencies(readLatencies);
    const writeStats = summarizeLatencies(writeLatencies);
    const rate5xxPct = totalRequests > 0 ? Number(((status5xx / totalRequests) * 100).toFixed(3)) : 0;

    const passed =
      readStats.p95Ms <= spec.readP95TargetMs &&
      writeStats.p95Ms <= spec.writeP95TargetMs &&
      rate5xxPct <= spec.max5xxRatePct &&
      networkErrors === 0 &&
      unexpectedStatus === 0 &&
      crossTenantLeaks === 0 &&
      remainingSessions === 0;

    return {
      scale: spec.id,
      branches: { companyA: spec.branchesA, companyB: spec.branchesB },
      vus: spec.vus,
      durationSec: spec.durationSec,
      totalRequests,
      readStats,
      writeStats,
      status5xx,
      rate5xxPct,
      unexpectedStatus,
      networkErrors,
      crossTenantLeaks,
      remainingSessions,
      targets: {
        readP95Ms: spec.readP95TargetMs,
        writeP95Ms: spec.writeP95TargetMs,
        max5xxRatePct: spec.max5xxRatePct,
      },
      passed,
    };
  } finally {
    try { await server?.close(); }
    finally { await database.close(); }
  }
}

async function main() {
  process.env.TEST_DATABASE_URL ??= parse(readFileSync(".env.test")).TEST_DATABASE_URL;
  if (!process.env.TEST_DATABASE_URL) throw new Error("RC-15 requires TEST_DATABASE_URL");
  const operationalUrl = parse(readFileSync(".env")).DATABASE_URL;
  const host = (u: string) => new URL(u).hostname.replace(/-pooler(?=\.)/, "");
  if (host(process.env.TEST_DATABASE_URL) === host(operationalUrl)) {
    throw new Error("RC-15 refuses to run against the operational database endpoint");
  }

  const scales = parseArgs();
  const buildId = existsSync(".next/BUILD_ID") ? readFileSync(".next/BUILD_ID", "utf8").trim() : "unknown";
  const results = [];
  for (const spec of scales) {
    const outcome = await runScale(spec);
    results.push(outcome);
    console.info(`[RC-15] ${spec.id} => total=${outcome.totalRequests} readP95=${outcome.readStats.p95Ms}ms writeP95=${outcome.writeStats.p95Ms}ms 5xx=${outcome.status5xx} leaks=${outcome.crossTenantLeaks} passed=${outcome.passed}`);
  }

  mkdirSync(".tmp", { recursive: true });
  const report = { executedAt: new Date().toISOString(), buildId, results };
  writeFileSync(".tmp/rc15-load-results.json", JSON.stringify(report, null, 2));
  console.info("\n[RC-15] Reporte escrito en .tmp/rc15-load-results.json");
}

main().catch(err => {
  console.error("[RC-15] Error fatal:", err);
  process.exit(1);
});
