import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { COMPANY_ID } from "./seed-constants";
import { createDemoContext, type DemoContext } from "./seed-demo-contract";
import { finalizeDemoProjections, type DemoFinalizeSummary } from "./seed-demo-finalize";

export interface DemoRefreshGuardInput {
  args: string[];
  environment?: string;
  companyId?: string;
}

/**
 * SA-17 (AUD-07): Guarda estricta para refresh no destructivo del día demo.
 * Rechaza producción, empresas ajenas al tenant demo y ejecuciones sin bandera
 * explícita `--refresh-demo`.
 */
export function assertDemoRefreshAllowed(input: DemoRefreshGuardInput): void {
  if (input.environment === "production") {
    throw new Error("El refresh demo no puede ejecutarse con NODE_ENV=production.");
  }
  if (!input.args.includes("--refresh-demo")) {
    throw new Error("Se requiere la bandera explícita --refresh-demo para actualizar el día demo.");
  }
  if (input.companyId && input.companyId !== COMPANY_ID) {
    throw new Error("El refresh demo sólo opera sobre la empresa demo autorizada.");
  }
}

export interface DemoRefreshResult {
  status: "COMPLETE" | "SKIPPED_LOCKED" | "INCOMPLETE";
  businessDate: string;
  version: string;
  refreshedAt: string;
  finalized?: DemoFinalizeSummary;
  error?: string;
}

export interface DemoRefreshDeps {
  tryAcquireLock?: () => Promise<boolean>;
  releaseLock?: () => Promise<void>;
  finalize?: (ctx: DemoContext) => Promise<DemoFinalizeSummary>;
}

const DEMO_REFRESH_LOCK_KEY = "pulso:demo-refresh";

async function defaultTryAcquireLock(): Promise<boolean> {
  const res = await db.execute(
    sql`SELECT pg_try_advisory_lock(hashtextextended(${DEMO_REFRESH_LOCK_KEY}, 0)) AS locked`,
  );
  const rows = Array.isArray(res) ? res : (res as { rows?: Array<{ locked?: boolean }> }).rows ?? [];
  return Boolean(rows[0]?.locked);
}

async function defaultReleaseLock(): Promise<void> {
  await db.execute(
    sql`SELECT pg_advisory_unlock(hashtextextended(${DEMO_REFRESH_LOCK_KEY}, 0))`,
  );
}

/**
 * Actualiza el día operativo demo sin borrar historial, sin pisar revisiones ni
 * evidencias capturadas por el usuario y protegido contra ejecución concurrente.
 */
export async function runDemoRefresh(
  ctx: DemoContext = createDemoContext(process.env.DEMO_SEED_NOW || new Date()),
  deps: DemoRefreshDeps = {},
): Promise<DemoRefreshResult> {
  const tryLock = deps.tryAcquireLock ?? defaultTryAcquireLock;
  const releaseLock = deps.releaseLock ?? defaultReleaseLock;
  const finalize = deps.finalize ?? finalizeDemoProjections;

  const acquired = await tryLock();
  if (!acquired) {
    return {
      status: "SKIPPED_LOCKED",
      businessDate: ctx.businessDate,
      version: ctx.version,
      refreshedAt: new Date().toISOString(),
    };
  }

  try {
    const finalized = await finalize(ctx);
    return {
      status: finalized.status === "COMPLETE" ? "COMPLETE" : "INCOMPLETE",
      businessDate: ctx.businessDate,
      version: ctx.version,
      refreshedAt: new Date().toISOString(),
      finalized,
      ...(finalized.error ? { error: finalized.error } : {}),
    };
  } catch (error) {
    return {
      status: "INCOMPLETE",
      businessDate: ctx.businessDate,
      version: ctx.version,
      refreshedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    try {
      await releaseLock();
    } catch {
      // Best-effort unlock; connection close also releases session advisory locks.
    }
  }
}

if (require.main === module) {
  assertDemoRefreshAllowed({
    args: process.argv.slice(2),
    environment: process.env.NODE_ENV,
    companyId: COMPANY_ID,
  });
  runDemoRefresh()
    .then((result) => {
      console.log("[demo-refresh]", JSON.stringify(result));
      if (result.status === "INCOMPLETE") process.exitCode = 1;
    })
    .catch((err) => {
      console.error("[demo-refresh] error:", err);
      process.exitCode = 1;
    });
}
